const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const db = require('../config/database');
const { validate } = require('../middleware/validation');
const { verifyToken, isFranchisee } = require('../middleware/auth');
const { sendEmail, sendBulkEmail } = require('../utils/email');
const multer = require('multer');
const path = require('path');

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        if (file.fieldname === 'profileImage') {
            cb(null, 'uploads/profiles/')
        } else if (file.fieldname === 'identityDocument') {
            cb(null, 'uploads/documents/')
        } else if (file.fieldname === 'reportPhotos') {
            cb(null, 'uploads/reports/')
        } else {
            cb(null, 'uploads/misc/')
        }
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname))
    }
});

const upload = multer({
    storage: storage,
    limits: {
        fileSize: process.env.MAX_FILE_SIZE || 10485760
    }
});

router.get('/dashboard', verifyToken, isFranchisee, async (req, res) => {
    try {
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);

        const [stats] = await db.query(
            `SELECT
                (SELECT COUNT(*) FROM events WHERE franchisee_id = ? AND status = 'published') as active_events,
                (SELECT COUNT(*) FROM events WHERE franchisee_id = ? AND event_date >= CURDATE()) as upcoming_events,
                (SELECT COUNT(*) FROM events WHERE franchisee_id = ? AND status = 'completed') as completed_events,
                (SELECT SUM(current_participants) FROM events WHERE franchisee_id = ? AND status = 'published') as total_participants,
                (SELECT SUM(amount) FROM payments WHERE franchisee_id = ? AND type = 'monthly_royalty' AND status = 'completed') as total_royalty_paid,
                (SELECT COUNT(*) FROM event_participants ep
                 JOIN events e ON ep.event_id = e.id
                 WHERE e.franchisee_id = ? AND ep.created_at >= ?) as today_bookings`,
            [req.franchiseeId, req.franchiseeId, req.franchiseeId, req.franchiseeId, req.franchiseeId, req.franchiseeId, todayStart]
        );

        const upcomingEvents = await db.query(
            `SELECT e.*, COUNT(ep.id) as participant_count
             FROM events e
             LEFT JOIN event_participants ep ON e.id = ep.event_id AND ep.status IN ('confirmed', 'pending')
             WHERE e.franchisee_id = ? AND e.event_date >= CURDATE() AND e.status = 'published'
             GROUP BY e.id
             ORDER BY e.event_date ASC, e.start_time ASC
             LIMIT 5`,
            [req.franchiseeId]
        );

        const recentBookings = await db.query(
            `SELECT ep.*, e.title as event_title, e.event_date
             FROM event_participants ep
             JOIN events e ON ep.event_id = e.id
             WHERE e.franchisee_id = ?
             ORDER BY ep.created_at DESC
             LIMIT 10`,
            [req.franchiseeId]
        );

        const monthlyRevenue = await db.query(
            `SELECT
                DATE_FORMAT(event_date, '%Y-%m') as month,
                COUNT(DISTINCT e.id) as event_count,
                SUM(e.current_participants * e.fee) as revenue
             FROM events e
             WHERE e.franchisee_id = ? AND e.status IN ('published', 'completed')
             GROUP BY DATE_FORMAT(event_date, '%Y-%m')
             ORDER BY month DESC
             LIMIT 12`,
            [req.franchiseeId]
        );

        res.json({
            success: true,
            data: {
                stats: stats[0],
                upcomingEvents,
                recentBookings,
                monthlyRevenue,
                franchisee: {
                    id: req.franchisee.id,
                    name: req.franchisee.representative_name,
                    status: req.franchisee.status,
                    identityVerified: req.franchisee.identity_verified
                }
            }
        });
    } catch (error) {
        console.error('Dashboard error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch dashboard data'
        });
    }
});

router.get('/profile', verifyToken, isFranchisee, async (req, res) => {
    try {
        const [franchisee] = await db.query(
            `SELECT f.*, m.name as municipality_name, p.name as prefecture_name
             FROM franchisees f
             JOIN municipalities m ON f.municipality_id = m.id
             JOIN prefectures p ON m.prefecture_id = p.id
             WHERE f.id = ?`,
            [req.franchiseeId]
        );

        res.json({
            success: true,
            data: franchisee[0]
        });
    } catch (error) {
        console.error('Profile fetch error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch profile'
        });
    }
});

router.put('/profile',
    verifyToken,
    isFranchisee,
    upload.single('profileImage'),
    [
        body('representativeName').optional().trim(),
        body('bio').optional().trim(),
        body('phone').optional().trim(),
        body('lineOfficialUrl').optional().isURL(),
        body('websiteUrl').optional().isURL(),
        body('instagramUrl').optional().isURL(),
        body('twitterUrl').optional().isURL(),
        body('profileImageType').optional().isIn(['photo', 'logo', 'avatar'])
    ],
    validate,
    async (req, res) => {
        try {
            const updateFields = {};
            const allowedFields = [
                'representative_name', 'representative_furigana', 'bio', 'phone',
                'postal_code', 'address', 'line_official_url', 'website_url',
                'instagram_url', 'twitter_url', 'profile_image_type'
            ];

            Object.keys(req.body).forEach(key => {
                const dbField = key.replace(/([A-Z])/g, '_$1').toLowerCase();
                if (allowedFields.includes(dbField)) {
                    updateFields[dbField] = req.body[key];
                }
            });

            if (req.file) {
                updateFields.profile_image_url = `/uploads/profiles/${req.file.filename}`;
            }

            if (Object.keys(updateFields).length > 0) {
                const setClause = Object.keys(updateFields)
                    .map(key => `${key} = ?`)
                    .join(', ');

                await db.query(
                    `UPDATE franchisees SET ${setClause} WHERE id = ?`,
                    [...Object.values(updateFields), req.franchiseeId]
                );
            }

            res.json({
                success: true,
                message: 'Profile updated successfully'
            });
        } catch (error) {
            console.error('Profile update error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to update profile'
            });
        }
    }
);

router.post('/identity-verification',
    verifyToken,
    isFranchisee,
    upload.single('identityDocument'),
    async (req, res) => {
        try {
            if (!req.file) {
                return res.status(400).json({
                    success: false,
                    message: 'Identity document is required'
                });
            }

            const documentUrl = `/uploads/documents/${req.file.filename}`;

            await db.query(
                'UPDATE franchisees SET identity_document_url = ? WHERE id = ?',
                [documentUrl, req.franchiseeId]
            );

            res.json({
                success: true,
                message: 'Identity document uploaded successfully',
                data: { documentUrl }
            });
        } catch (error) {
            console.error('Identity verification error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to upload identity document'
            });
        }
    }
);

router.post('/event-report/:eventId',
    verifyToken,
    isFranchisee,
    upload.array('photos', 5),
    [
        body('actualParticipants').isInt({ min: 0 }),
        body('revenue').isFloat({ min: 0 }),
        body('reportText').notEmpty()
    ],
    validate,
    async (req, res) => {
        try {
            const { eventId } = req.params;
            const { actualParticipants, revenue, reportText, issues } = req.body;

            const [event] = await db.query(
                'SELECT * FROM events WHERE id = ? AND franchisee_id = ?',
                [eventId, req.franchiseeId]
            );

            if (!event || event.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Event not found'
                });
            }

            const photos = req.files ? req.files.map(file => `/uploads/reports/${file.filename}`) : [];

            await db.transaction(async (connection) => {
                await connection.execute(
                    `INSERT INTO event_reports
                     (event_id, actual_participants, revenue, report_text, photos, issues)
                     VALUES (?, ?, ?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE
                     actual_participants = VALUES(actual_participants),
                     revenue = VALUES(revenue),
                     report_text = VALUES(report_text),
                     photos = VALUES(photos),
                     issues = VALUES(issues)`,
                    [eventId, actualParticipants, revenue, reportText, JSON.stringify(photos), issues]
                );

                await connection.execute(
                    `UPDATE events SET status = 'completed' WHERE id = ?`,
                    [eventId]
                );
            });

            res.json({
                success: true,
                message: 'Event report submitted successfully'
            });
        } catch (error) {
            console.error('Event report error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to submit event report'
            });
        }
    }
);

router.post('/message-participants/:eventId',
    verifyToken,
    isFranchisee,
    [
        body('subject').notEmpty(),
        body('message').notEmpty()
    ],
    validate,
    async (req, res) => {
        try {
            const { eventId } = req.params;
            const { subject, message } = req.body;

            const [event] = await db.query(
                'SELECT title FROM events WHERE id = ? AND franchisee_id = ?',
                [eventId, req.franchiseeId]
            );

            if (!event || event.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Event not found'
                });
            }

            const participants = await db.query(
                `SELECT DISTINCT email, name
                 FROM event_participants
                 WHERE event_id = ? AND status IN ('confirmed', 'pending') AND email IS NOT NULL`,
                [eventId]
            );

            if (participants.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: 'No participants to message'
                });
            }

            const results = await sendBulkEmail(
                participants,
                subject,
                null,
                {
                    message,
                    eventTitle: event[0].title,
                    organizerName: req.franchisee.representative_name
                }
            );

            res.json({
                success: true,
                message: `Messages sent to ${participants.length} participants`,
                data: {
                    sent: results.filter(r => r.success).length,
                    failed: results.filter(r => !r.success).length
                }
            });
        } catch (error) {
            console.error('Message participants error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to send messages'
            });
        }
    }
);

router.get('/analytics', verifyToken, isFranchisee, async (req, res) => {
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

        const eventStats = await db.query(
            `SELECT
                COUNT(*) as total_events,
                AVG(current_participants) as avg_participants,
                AVG(fee) as avg_fee,
                SUM(current_participants * fee) as total_revenue,
                AVG((current_participants / max_participants) * 100) as avg_fill_rate
             FROM events
             WHERE franchisee_id = ? AND event_date >= ${dateFilter}`,
            [req.franchiseeId]
        );

        const participantDemographics = await db.query(
            `SELECT
                ep.gender,
                COUNT(*) as count,
                AVG(ep.participant_count) as avg_group_size
             FROM event_participants ep
             JOIN events e ON ep.event_id = e.id
             WHERE e.franchisee_id = ? AND ep.created_at >= ${dateFilter}
             GROUP BY ep.gender`,
            [req.franchiseeId]
        );

        const popularCategories = await db.query(
            `SELECT
                c.name as category,
                COUNT(*) as event_count,
                SUM(e.current_participants) as total_participants
             FROM events e
             LEFT JOIN event_categories c ON e.category_id = c.id
             WHERE e.franchisee_id = ? AND e.event_date >= ${dateFilter}
             GROUP BY e.category_id
             ORDER BY total_participants DESC`,
            [req.franchiseeId]
        );

        const cancellationRate = await db.query(
            `SELECT
                COUNT(CASE WHEN status = 'cancelled' THEN 1 END) as cancelled_count,
                COUNT(*) as total_bookings,
                (COUNT(CASE WHEN status = 'cancelled' THEN 1 END) / COUNT(*)) * 100 as cancellation_rate
             FROM event_participants ep
             JOIN events e ON ep.event_id = e.id
             WHERE e.franchisee_id = ? AND ep.created_at >= ${dateFilter}`,
            [req.franchiseeId]
        );

        res.json({
            success: true,
            data: {
                eventStats: eventStats[0],
                participantDemographics,
                popularCategories,
                cancellationRate: cancellationRate[0]
            }
        });
    } catch (error) {
        console.error('Analytics error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch analytics'
        });
    }
});

router.get('/reviews', verifyToken, isFranchisee, async (req, res) => {
    try {
        const reviews = await db.query(
            `SELECT r.*, e.title as event_title
             FROM reviews r
             JOIN events e ON r.event_id = e.id
             WHERE e.franchisee_id = ?
             ORDER BY r.created_at DESC
             LIMIT 50`,
            [req.franchiseeId]
        );

        const avgRating = await db.query(
            `SELECT AVG(r.rating) as average_rating, COUNT(*) as total_reviews
             FROM reviews r
             JOIN events e ON r.event_id = e.id
             WHERE e.franchisee_id = ? AND r.is_approved = TRUE`,
            [req.franchiseeId]
        );

        res.json({
            success: true,
            data: {
                reviews,
                stats: avgRating[0]
            }
        });
    } catch (error) {
        console.error('Reviews fetch error:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch reviews'
        });
    }
});

module.exports = router;