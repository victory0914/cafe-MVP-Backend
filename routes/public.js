const express = require('express');
const router = express.Router();
const db = require('../config/database');
const { query } = require('express-validator');
const { validate } = require('../middleware/validation');

router.get('/prefectures', async (req, res) => {
    try {
        const prefectures = await db.query(
            'SELECT id, name, name_kana, region FROM prefectures ORDER BY display_order, id'
        );

        res.json({
            success: true,
            data: prefectures
        });
    } catch (error) {
        console.error('Error fetching prefectures:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch prefectures'
        });
    }
});

router.get('/municipalities/:prefectureId',
    [query('prefectureId').isInt()],
    validate,
    async (req, res) => {
        try {
            const { prefectureId } = req.params;

            const municipalities = await db.query(
                `SELECT
                    m.id,
                    m.name,
                    m.name_kana,
                    m.is_available,
                    m.franchise_fee,
                    m.monthly_royalty,
                    m.max_franchisees,
                    m.current_franchisees,
                    (m.max_franchisees - m.current_franchisees) as available_slots,
                    COUNT(DISTINCT e.id) as event_count
                FROM municipalities m
                LEFT JOIN events e ON m.id = e.municipality_id AND e.status = 'published' AND e.event_date >= CURDATE()
                WHERE m.prefecture_id = ?
                GROUP BY m.id
                ORDER BY m.name`,
                [prefectureId]
            );

            res.json({
                success: true,
                data: municipalities
            });
        } catch (error) {
            console.error('Error fetching municipalities:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch municipalities'
            });
        }
    }
);

router.get('/events',
    [
        query('prefecture').optional().isInt(),
        query('municipality').optional().isInt(),
        query('category').optional().isInt(),
        query('date_from').optional().isDate(),
        query('date_to').optional().isDate(),
        query('page').optional().isInt({ min: 1 }),
        query('limit').optional().isInt({ min: 1, max: 50 })
    ],
    validate,
    async (req, res) => {
        try {
            const {
                prefecture,
                municipality,
                category,
                date_from,
                date_to,
                page = 1,
                limit = 20
            } = req.query;

            let whereConditions = ['e.status = "published"'];
            let params = [];

            if (municipality) {
                whereConditions.push('e.municipality_id = ?');
                params.push(municipality);
            } else if (prefecture) {
                whereConditions.push('m.prefecture_id = ?');
                params.push(prefecture);
            }

            if (category) {
                whereConditions.push('e.category_id = ?');
                params.push(category);
            }

            if (date_from) {
                whereConditions.push('e.event_date >= ?');
                params.push(date_from);
            } else {
                whereConditions.push('e.event_date >= CURDATE()');
            }

            if (date_to) {
                whereConditions.push('e.event_date <= ?');
                params.push(date_to);
            }

            const whereClause = whereConditions.join(' AND ');
            const offset = (page - 1) * limit;

            const countQuery = `
                SELECT COUNT(*) as total
                FROM events e
                JOIN municipalities m ON e.municipality_id = m.id
                WHERE ${whereClause}
            `;

            const [countResult] = await db.query(countQuery, params);
            const totalCount = countResult.total;

            const eventsQuery = `
                SELECT
                    e.id,
                    e.title,
                    e.slug,
                    e.description,
                    e.event_date,
                    e.start_time,
                    e.end_time,
                    e.venue_name,
                    e.venue_address,
                    e.max_participants,
                    e.current_participants,
                    e.fee,
                    e.main_image_url,
                    e.tags,
                    m.name as municipality_name,
                    p.name as prefecture_name,
                    c.name as category_name,
                    f.representative_name as organizer_name,
                    f.profile_image_url,
                    f.identity_verified
                FROM events e
                JOIN municipalities m ON e.municipality_id = m.id
                JOIN prefectures p ON m.prefecture_id = p.id
                JOIN franchisees f ON e.franchisee_id = f.id
                LEFT JOIN event_categories c ON e.category_id = c.id
                WHERE ${whereClause}
                ORDER BY e.event_date ASC, e.start_time ASC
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
            console.error('Error fetching events:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch events'
            });
        }
    }
);

router.get('/events/:slug', async (req, res) => {
    try {
        const { slug } = req.params;

        const eventQuery = `
            SELECT
                e.*,
                m.name as municipality_name,
                p.name as prefecture_name,
                c.name as category_name,
                f.representative_name as organizer_name,
                f.bio as organizer_bio,
                f.profile_image_url,
                f.profile_image_type,
                f.line_official_url,
                f.website_url,
                f.instagram_url,
                f.twitter_url,
                f.identity_verified
            FROM events e
            JOIN municipalities m ON e.municipality_id = m.id
            JOIN prefectures p ON m.prefecture_id = p.id
            JOIN franchisees f ON e.franchisee_id = f.id
            LEFT JOIN event_categories c ON e.category_id = c.id
            WHERE e.slug = ? AND e.status = 'published'
        `;

        const [event] = await db.query(eventQuery, [slug]);

        if (!event || event.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Event not found'
            });
        }

        await db.query(
            'UPDATE events SET view_count = view_count + 1 WHERE id = ?',
            [event[0].id]
        );

        const reviews = await db.query(
            `SELECT rating, comment, created_at
             FROM reviews
             WHERE event_id = ? AND is_approved = TRUE
             ORDER BY created_at DESC
             LIMIT 10`,
            [event[0].id]
        );

        const similarEvents = await db.query(
            `SELECT
                e.id, e.title, e.slug, e.event_date, e.start_time,
                e.venue_name, e.fee, e.main_image_url
             FROM events e
             WHERE e.municipality_id = ?
                AND e.id != ?
                AND e.status = 'published'
                AND e.event_date >= CURDATE()
             ORDER BY e.event_date ASC
             LIMIT 3`,
            [event[0].municipality_id, event[0].id]
        );

        res.json({
            success: true,
            data: {
                event: event[0],
                reviews,
                similarEvents
            }
        });
    } catch (error) {
        console.error('Error fetching event:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch event'
        });
    }
});

router.get('/categories', async (req, res) => {
    try {
        const categories = await db.query(
            'SELECT * FROM event_categories WHERE is_active = TRUE ORDER BY display_order, id'
        );

        res.json({
            success: true,
            data: categories
        });
    } catch (error) {
        console.error('Error fetching categories:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch categories'
        });
    }
});

router.get('/franchise-recruitment/:municipalityId',
    [query('municipalityId').isInt()],
    validate,
    async (req, res) => {
        try {
            const { municipalityId } = req.params;

            const [municipality] = await db.query(
                `SELECT
                    m.*,
                    p.name as prefecture_name,
                    (m.max_franchisees - m.current_franchisees) as available_slots
                 FROM municipalities m
                 JOIN prefectures p ON m.prefecture_id = p.id
                 WHERE m.id = ?`,
                [municipalityId]
            );

            if (!municipality || municipality.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Municipality not found'
                });
            }

            const isAvailable = municipality[0].is_available &&
                                municipality[0].available_slots > 0;

            res.json({
                success: true,
                data: {
                    municipality: municipality[0],
                    isAvailable,
                    message: isAvailable
                        ? `${municipality[0].name}でカフェ会を主催しませんか？`
                        : `${municipality[0].name}の募集枠は現在満員です`
                }
            });
        } catch (error) {
            console.error('Error checking franchise availability:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to check franchise availability'
            });
        }
    }
);

module.exports = router;