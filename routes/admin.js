const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { body, query } = require('express-validator');
const db = require('../config/database');
const { validate } = require('../middleware/validation');
const { verifyToken, isAdmin } = require('../middleware/auth');
const { sendEmail } = require('../utils/email');
const crypto = require('crypto');

router.get('/dashboard', verifyToken, isAdmin, async (req, res) => {
    try {
        const [stats] = await db.query(`
            SELECT
                (SELECT COUNT(*) FROM franchisees WHERE status = 'active') as active_franchisees,
                (SELECT COUNT(*) FROM franchisees WHERE status = 'pending') as pending_franchisees,
                (SELECT COUNT(*) FROM events WHERE status = 'published') as active_events,
                (SELECT COUNT(*) FROM municipalities) as total_municipalities,
                (SELECT SUM(current_franchisees) FROM municipalities) as occupied_slots,
                (SELECT SUM(max_franchisees) FROM municipalities) as total_slots,
                (SELECT SUM(amount) FROM payments WHERE type = 'franchise_fee' AND status = 'completed') as total_franchise_fees,
                (SELECT SUM(amount) FROM payments WHERE type = 'monthly_royalty' AND status = 'completed') as total_royalties,
                (SELECT COUNT(*) FROM event_participants WHERE status IN ('confirmed', 'pending')) as total_participants
        `);

        const recentFranchisees = await db.query(`
            SELECT f.*, m.name as municipality_name, p.name as prefecture_name
            FROM franchisees f
            JOIN municipalities m ON f.municipality_id = m.id
            JOIN prefectures p ON m.prefecture_id = p.id
            ORDER BY f.created_at DESC
            LIMIT 10
        `);

        const monthlyRevenue = await db.query(`
            SELECT
                DATE_FORMAT(paid_at, '%Y-%m') as month,
                type,
                SUM(amount) as revenue
            FROM payments
            WHERE status = 'completed' AND paid_at >= DATE_SUB(NOW(), INTERVAL 12 MONTH)
            GROUP BY DATE_FORMAT(paid_at, '%Y-%m'), type
            ORDER BY month DESC
        `);

        const topPerformingFranchisees = await db.query(`
            SELECT
                f.id,
                f.representative_name,
                m.name as municipality_name,
                COUNT(DISTINCT e.id) as event_count,
                SUM(e.current_participants) as total_participants,
                AVG((e.current_participants / e.max_participants) * 100) as avg_fill_rate
            FROM franchisees f
            JOIN municipalities m ON f.municipality_id = m.id
            LEFT JOIN events e ON f.id = e.franchisee_id AND e.status IN ('published', 'completed')
            WHERE f.status = 'active'
            GROUP BY f.id
            ORDER BY total_participants DESC
            LIMIT 10
        `);

        res.json({
            success: true,
            data: {
                stats: stats[0],
                recentFranchisees,
                monthlyRevenue,
                topPerformingFranchisees
            }
        });
    } catch (error) {
        console.error('Admin dashboard error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch dashboard data'
        });
    }
});

router.get('/franchisees',
    verifyToken,
    isAdmin,
    [
        query('status').optional().isIn(['pending', 'active', 'suspended', 'cancelled']),
        query('prefecture').optional().isInt(),
        query('municipality').optional().isInt(),
        query('page').optional().isInt({ min: 1 }),
        query('limit').optional().isInt({ min: 1, max: 100 })
    ],
    validate,
    async (req, res) => {
        try {
            const {
                status,
                prefecture,
                municipality,
                page = 1,
                limit = 20
            } = req.query;

            let whereConditions = [];
            let params = [];

            if (status) {
                whereConditions.push('f.status = ?');
                params.push(status);
            }

            if (municipality) {
                whereConditions.push('f.municipality_id = ?');
                params.push(municipality);
            } else if (prefecture) {
                whereConditions.push('m.prefecture_id = ?');
                params.push(prefecture);
            }

            const whereClause = whereConditions.length > 0
                ? `WHERE ${whereConditions.join(' AND ')}`
                : '';

            const offset = (page - 1) * limit;

            const countQuery = `
                SELECT COUNT(*) as total
                FROM franchisees f
                JOIN municipalities m ON f.municipality_id = m.id
                ${whereClause}
            `;

            const [countResult] = await db.query(countQuery, params);
            const totalCount = countResult.total;

            const franchiseesQuery = `
                SELECT
                    f.*,
                    m.name as municipality_name,
                    p.name as prefecture_name,
                    u.email,
                    u.last_login,
                    COUNT(DISTINCT e.id) as event_count,
                    SUM(py.amount) as total_payments
                FROM franchisees f
                JOIN users u ON f.user_id = u.id
                JOIN municipalities m ON f.municipality_id = m.id
                JOIN prefectures p ON m.prefecture_id = p.id
                LEFT JOIN events e ON f.id = e.franchisee_id
                LEFT JOIN payments py ON f.id = py.franchisee_id AND py.status = 'completed'
                ${whereClause}
                GROUP BY f.id
                ORDER BY f.created_at DESC
                LIMIT ? OFFSET ?
            `;

            params.push(limit, offset);
            const franchisees = await db.query(franchiseesQuery, params);

            res.json({
                success: true,
                data: {
                    franchisees,
                    pagination: {
                        page: parseInt(page),
                        limit: parseInt(limit),
                        total: totalCount,
                        pages: Math.ceil(totalCount / limit)
                    }
                }
            });
        } catch (error) {
            console.error('Franchisees fetch error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch franchisees'
            });
        }
    }
);

router.post('/franchisees/:franchiseeId/approve',
    verifyToken,
    isAdmin,
    async (req, res) => {
        try {
            const { franchiseeId } = req.params;

            const [franchisee] = await db.query(
                `SELECT f.*, u.email
                 FROM franchisees f
                 JOIN users u ON f.user_id = u.id
                 WHERE f.id = ?`,
                [franchiseeId]
            );

            if (!franchisee || franchisee.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Franchisee not found'
                });
            }

            if (franchisee[0].status !== 'pending') {
                return res.status(400).json({
                    success: false,
                    message: 'Franchisee is not in pending status'
                });
            }

            const tempPassword = crypto.randomBytes(8).toString('hex');
            const hashedPassword = await bcrypt.hash(tempPassword, 10);

            await db.transaction(async (connection) => {
                await connection.execute(
                    `UPDATE franchisees
                     SET status = 'active',
                         approval_date = NOW(),
                         identity_verified = TRUE
                     WHERE id = ?`,
                    [franchiseeId]
                );

                await connection.execute(
                    `UPDATE users
                     SET password_hash = ?, is_verified = TRUE
                     WHERE id = ?`,
                    [hashedPassword, franchisee[0].user_id]
                );

                await connection.execute(
                    `UPDATE municipalities
                     SET current_franchisees = current_franchisees + 1
                     WHERE id = ?`,
                    [franchisee[0].municipality_id]
                );

                await sendEmail({
                    to: franchisee[0].email,
                    template: 'franchise-approved',
                    data: {
                        name: franchisee[0].representative_name,
                        franchiseNumber: franchisee[0].franchise_number,
                        loginUrl: `${process.env.FRONTEND_URL}/login`,
                        email: franchisee[0].email,
                        password: tempPassword
                    }
                });
            });

            res.json({
                success: true,
                message: 'Franchisee approved successfully'
            });
        } catch (error) {
            console.error('Franchisee approval error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to approve franchisee'
            });
        }
    }
);

router.post('/franchisees/:franchiseeId/suspend',
    verifyToken,
    isAdmin,
    [body('reason').notEmpty()],
    validate,
    async (req, res) => {
        try {
            const { franchiseeId } = req.params;
            const { reason } = req.body;

            await db.query(
                `UPDATE franchisees
                 SET status = 'suspended',
                     suspension_date = NOW()
                 WHERE id = ?`,
                [franchiseeId]
            );

            await db.query(
                `INSERT INTO audit_logs (user_id, action, table_name, record_id, new_values)
                 VALUES (?, 'suspend_franchisee', 'franchisees', ?, ?)`,
                [req.userId, franchiseeId, JSON.stringify({ reason })]
            );

            res.json({
                success: true,
                message: 'Franchisee suspended successfully'
            });
        } catch (error) {
            console.error('Franchisee suspension error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to suspend franchisee'
            });
        }
    }
);

router.get('/events',
    verifyToken,
    isAdmin,
    [
        query('status').optional().isIn(['draft', 'published', 'cancelled', 'completed']),
        query('franchiseeId').optional().isInt(),
        query('page').optional().isInt({ min: 1 }),
        query('limit').optional().isInt({ min: 1, max: 100 })
    ],
    validate,
    async (req, res) => {
        try {
            const {
                status,
                franchiseeId,
                page = 1,
                limit = 20
            } = req.query;

            let whereConditions = [];
            let params = [];

            if (status) {
                whereConditions.push('e.status = ?');
                params.push(status);
            }

            if (franchiseeId) {
                whereConditions.push('e.franchisee_id = ?');
                params.push(franchiseeId);
            }

            const whereClause = whereConditions.length > 0
                ? `WHERE ${whereConditions.join(' AND ')}`
                : '';

            const offset = (page - 1) * limit;

            const countQuery = `SELECT COUNT(*) as total FROM events e ${whereClause}`;
            const [countResult] = await db.query(countQuery, params);
            const totalCount = countResult.total;

            const eventsQuery = `
                SELECT
                    e.*,
                    f.representative_name as organizer_name,
                    f.franchise_number,
                    m.name as municipality_name,
                    p.name as prefecture_name,
                    c.name as category_name,
                    COUNT(DISTINCT ep.id) as participant_count
                FROM events e
                JOIN franchisees f ON e.franchisee_id = f.id
                JOIN municipalities m ON e.municipality_id = m.id
                JOIN prefectures p ON m.prefecture_id = p.id
                LEFT JOIN event_categories c ON e.category_id = c.id
                LEFT JOIN event_participants ep ON e.id = ep.event_id AND ep.status IN ('confirmed', 'pending')
                ${whereClause}
                GROUP BY e.id
                ORDER BY e.created_at DESC
                LIMIT ? OFFSET ?
            `;

            params.push(limit, offset);
            const events = await db.query(eventsQuery, params);

            res.json({
                success: true,
                data: {
                    events,
                    pagination: {
                        page: parseInt(page),
                        limit: parseInt(limit),
                        total: totalCount,
                        pages: Math.ceil(totalCount / limit)
                    }
                }
            });
        } catch (error) {
            console.error('Events fetch error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch events'
            });
        }
    }
);

router.delete('/events/:eventId',
    verifyToken,
    isAdmin,
    async (req, res) => {
        try {
            const { eventId } = req.params;

            await db.query('DELETE FROM events WHERE id = ?', [eventId]);

            res.json({
                success: true,
                message: 'Event deleted successfully'
            });
        } catch (error) {
            console.error('Event deletion error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to delete event'
            });
        }
    }
);

router.get('/payments',
    verifyToken,
    isAdmin,
    [
        query('type').optional().isIn(['franchise_fee', 'monthly_royalty', 'penalty', 'refund']),
        query('status').optional().isIn(['pending', 'completed', 'failed', 'refunded']),
        query('franchiseeId').optional().isInt(),
        query('dateFrom').optional().isDate(),
        query('dateTo').optional().isDate(),
        query('page').optional().isInt({ min: 1 }),
        query('limit').optional().isInt({ min: 1, max: 100 })
    ],
    validate,
    async (req, res) => {
        try {
            const {
                type,
                status,
                franchiseeId,
                dateFrom,
                dateTo,
                page = 1,
                limit = 20
            } = req.query;

            let whereConditions = [];
            let params = [];

            if (type) {
                whereConditions.push('p.type = ?');
                params.push(type);
            }

            if (status) {
                whereConditions.push('p.status = ?');
                params.push(status);
            }

            if (franchiseeId) {
                whereConditions.push('p.franchisee_id = ?');
                params.push(franchiseeId);
            }

            if (dateFrom) {
                whereConditions.push('DATE(p.created_at) >= ?');
                params.push(dateFrom);
            }

            if (dateTo) {
                whereConditions.push('DATE(p.created_at) <= ?');
                params.push(dateTo);
            }

            const whereClause = whereConditions.length > 0
                ? `WHERE ${whereConditions.join(' AND ')}`
                : '';

            const offset = (page - 1) * limit;

            const countQuery = `SELECT COUNT(*) as total FROM payments p ${whereClause}`;
            const [countResult] = await db.query(countQuery, params);
            const totalCount = countResult.total;

            const paymentsQuery = `
                SELECT
                    p.*,
                    f.representative_name,
                    f.franchise_number,
                    m.name as municipality_name
                FROM payments p
                JOIN franchisees f ON p.franchisee_id = f.id
                JOIN municipalities m ON f.municipality_id = m.id
                ${whereClause}
                ORDER BY p.created_at DESC
                LIMIT ? OFFSET ?
            `;

            params.push(limit, offset);
            const payments = await db.query(paymentsQuery, params);

            const [summary] = await db.query(`
                SELECT
                    SUM(CASE WHEN status = 'completed' THEN amount ELSE 0 END) as total_completed,
                    SUM(CASE WHEN status = 'pending' THEN amount ELSE 0 END) as total_pending,
                    SUM(CASE WHEN status = 'failed' THEN amount ELSE 0 END) as total_failed
                FROM payments
                ${whereClause}
            `, params.slice(0, -2));

            res.json({
                success: true,
                data: {
                    payments,
                    summary: summary,
                    pagination: {
                        page: parseInt(page),
                        limit: parseInt(limit),
                        total: totalCount,
                        pages: Math.ceil(totalCount / limit)
                    }
                }
            });
        } catch (error) {
            console.error('Payments fetch error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch payments'
            });
        }
    }
);

router.put('/municipalities/:municipalityId',
    verifyToken,
    isAdmin,
    [
        body('franchiseFee').optional().isFloat({ min: 0 }),
        body('monthlyRoyalty').optional().isFloat({ min: 0 }),
        body('maxFranchisees').optional().isInt({ min: 1 }),
        body('isAvailable').optional().isBoolean()
    ],
    validate,
    async (req, res) => {
        try {
            const { municipalityId } = req.params;
            const updateFields = {};

            if (req.body.franchiseFee !== undefined) {
                updateFields.franchise_fee = req.body.franchiseFee;
            }
            if (req.body.monthlyRoyalty !== undefined) {
                updateFields.monthly_royalty = req.body.monthlyRoyalty;
            }
            if (req.body.maxFranchisees !== undefined) {
                updateFields.max_franchisees = req.body.maxFranchisees;
            }
            if (req.body.isAvailable !== undefined) {
                updateFields.is_available = req.body.isAvailable;
            }

            const setClause = Object.keys(updateFields)
                .map(key => `${key} = ?`)
                .join(', ');

            if (setClause) {
                await db.query(
                    `UPDATE municipalities SET ${setClause} WHERE id = ?`,
                    [...Object.values(updateFields), municipalityId]
                );
            }

            res.json({
                success: true,
                message: 'Municipality updated successfully'
            });
        } catch (error) {
            console.error('Municipality update error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to update municipality'
            });
        }
    }
);

router.get('/owner-change-requests',
    verifyToken,
    isAdmin,
    async (req, res) => {
        try {
            const requests = await db.query(`
                SELECT
                    ocr.*,
                    of.representative_name as old_owner_name,
                    of.franchise_number as old_franchise_number,
                    nf.representative_name as new_owner_name,
                    m.name as municipality_name
                FROM owner_change_requests ocr
                JOIN franchisees of ON ocr.old_franchisee_id = of.id
                LEFT JOIN franchisees nf ON ocr.new_franchisee_id = nf.id
                JOIN municipalities m ON ocr.municipality_id = m.id
                ORDER BY ocr.created_at DESC
            `);

            res.json({
                success: true,
                data: requests
            });
        } catch (error) {
            console.error('Owner change requests fetch error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch owner change requests'
            });
        }
    }
);

router.post('/owner-change-requests/:requestId/approve',
    verifyToken,
    isAdmin,
    async (req, res) => {
        try {
            const { requestId } = req.params;

            const [request] = await db.query(
                'SELECT * FROM owner_change_requests WHERE id = ?',
                [requestId]
            );

            if (!request || request.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Request not found'
                });
            }

            await db.transaction(async (connection) => {
                await connection.execute(
                    `UPDATE owner_change_requests
                     SET status = 'approved',
                         approved_by = ?,
                         approved_at = NOW()
                     WHERE id = ?`,
                    [req.userId, requestId]
                );

                await connection.execute(
                    `UPDATE events
                     SET franchisee_id = ?
                     WHERE franchisee_id = ? AND status IN ('draft', 'published')`,
                    [request[0].new_franchisee_id, request[0].old_franchisee_id]
                );

                await connection.execute(
                    `UPDATE franchisees SET status = 'cancelled' WHERE id = ?`,
                    [request[0].old_franchisee_id]
                );

                await connection.execute(
                    `UPDATE franchisees SET status = 'active' WHERE id = ?`,
                    [request[0].new_franchisee_id]
                );
            });

            res.json({
                success: true,
                message: 'Owner change request approved successfully'
            });
        } catch (error) {
            console.error('Owner change approval error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to approve owner change request'
            });
        }
    }
);

router.get('/analytics',
    verifyToken,
    isAdmin,
    async (req, res) => {
        try {
            const { period = '30days' } = req.query;
            let dateFilter = 'DATE_SUB(CURDATE(), INTERVAL 30 DAY)';

            switch (period) {
                case '7days':
                    dateFilter = 'DATE_SUB(CURDATE(), INTERVAL 7 DAY)';
                    break;
                case '30days':
                    dateFilter = 'DATE_SUB(CURDATE(), INTERVAL 30 DAY)';
                    break;
                case '3months':
                    dateFilter = 'DATE_SUB(CURDATE(), INTERVAL 3 MONTH)';
                    break;
                case '1year':
                    dateFilter = 'DATE_SUB(CURDATE(), INTERVAL 1 YEAR)';
                    break;
            }

            const growthMetrics = await db.query(`
                SELECT
                    DATE_FORMAT(created_at, '%Y-%m') as month,
                    COUNT(*) as new_franchisees
                FROM franchisees
                WHERE created_at >= ${dateFilter}
                GROUP BY DATE_FORMAT(created_at, '%Y-%m')
                ORDER BY month
            `);

            const regionalDistribution = await db.query(`
                SELECT
                    p.name as prefecture,
                    COUNT(f.id) as franchisee_count,
                    SUM(m.max_franchisees) as total_slots,
                    AVG((m.current_franchisees / m.max_franchisees) * 100) as occupancy_rate
                FROM prefectures p
                LEFT JOIN municipalities m ON p.id = m.prefecture_id
                LEFT JOIN franchisees f ON m.id = f.municipality_id AND f.status = 'active'
                GROUP BY p.id
                ORDER BY franchisee_count DESC
            `);

            const eventTrends = await db.query(`
                SELECT
                    DATE_FORMAT(event_date, '%Y-%m') as month,
                    COUNT(*) as event_count,
                    SUM(current_participants) as total_participants,
                    AVG((current_participants / max_participants) * 100) as avg_fill_rate
                FROM events
                WHERE event_date >= ${dateFilter}
                GROUP BY DATE_FORMAT(event_date, '%Y-%m')
                ORDER BY month
            `);

            const revenueAnalysis = await db.query(`
                SELECT
                    type,
                    COUNT(*) as transaction_count,
                    SUM(amount) as total_revenue,
                    AVG(amount) as avg_amount
                FROM payments
                WHERE status = 'completed' AND created_at >= ${dateFilter}
                GROUP BY type
            `);

            res.json({
                success: true,
                data: {
                    growthMetrics,
                    regionalDistribution,
                    eventTrends,
                    revenueAnalysis
                }
            });
        } catch (error) {
            console.error('Analytics error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch analytics'
            });
        }
    }
);

module.exports = router;