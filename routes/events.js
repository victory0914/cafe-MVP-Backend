const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const db = require('../config/database');
const { validate } = require('../middleware/validation');
const { verifyToken, isFranchisee } = require('../middleware/auth');
const multer = require('multer');
const path = require('path');

const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, 'uploads/events/')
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
    },
    fileFilter: (req, file, cb) => {
        const allowedTypes = /jpeg|jpg|png|gif|webp/;
        const extname = allowedTypes.test(path.extname(file.originalname).toLowerCase());
        const mimetype = allowedTypes.test(file.mimetype);

        if (mimetype && extname) {
            return cb(null, true);
        } else {
            cb(new Error('Only image files are allowed'));
        }
    }
});

router.get('/my-events', verifyToken, isFranchisee, async (req, res) => {
    try {
        const events = await db.query(
            `SELECT e.*, c.name as category_name,
                    m.name as municipality_name,
                    COUNT(DISTINCT ep.id) as participant_count
             FROM events e
             LEFT JOIN event_categories c ON e.category_id = c.id
             LEFT JOIN municipalities m ON e.municipality_id = m.id
             LEFT JOIN event_participants ep ON e.id = ep.event_id AND ep.status IN ('confirmed', 'pending')
             WHERE e.franchisee_id = ?
             GROUP BY e.id
             ORDER BY e.event_date DESC, e.start_time DESC`,
            [req.franchiseeId]
        );

        res.json({
            success: true,
            data: events
        });
    } catch (error) {
        console.error('Error fetching events:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch events'
        });
    }
});

router.post('/create',
    verifyToken,
    isFranchisee,
    upload.single('mainImage'),
    [
        body('title').notEmpty().trim(),
        body('description').notEmpty(),
        body('eventDate').isDate(),
        body('startTime').matches(/^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/),
        body('endTime').matches(/^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/),
        body('venueName').notEmpty().trim(),
        body('venueAddress').notEmpty().trim(),
        body('maxParticipants').isInt({ min: 1, max: 100 }),
        body('fee').isFloat({ min: 0 })
    ],
    validate,
    async (req, res) => {
        try {
            const {
                title,
                description,
                purpose,
                eventDate,
                startTime,
                endTime,
                venueName,
                venueAddress,
                venueMapUrl,
                maxParticipants,
                fee,
                feeDescription,
                categoryId,
                ageMin,
                ageMax,
                genderRestriction,
                tags
            } = req.body;

            const slug = title.toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '') + '-' + Date.now();

            const mainImageUrl = req.file ? `/uploads/events/${req.file.filename}` : null;

            const [result] = await db.query(
                `INSERT INTO events (
                    franchisee_id, municipality_id, category_id, title, slug, description,
                    purpose, event_date, start_time, end_time, venue_name, venue_address,
                    venue_map_url, max_participants, fee, fee_description, age_min, age_max,
                    gender_restriction, main_image_url, tags, status, publish_date
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NOW())`,
                [
                    req.franchiseeId,
                    req.franchisee.municipality_id,
                    categoryId || null,
                    title,
                    slug,
                    description,
                    purpose,
                    eventDate,
                    startTime,
                    endTime,
                    venueName,
                    venueAddress,
                    venueMapUrl,
                    maxParticipants,
                    fee,
                    feeDescription,
                    ageMin,
                    ageMax,
                    genderRestriction || 'all',
                    mainImageUrl,
                    tags ? JSON.stringify(tags) : null
                ]
            );

            res.status(201).json({
                success: true,
                message: 'Event created successfully',
                data: {
                    id: result.insertId,
                    slug
                }
            });
        } catch (error) {
            console.error('Error creating event:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to create event'
            });
        }
    }
);

router.put('/update/:eventId',
    verifyToken,
    isFranchisee,
    upload.single('mainImage'),
    [
        body('title').optional().trim(),
        body('description').optional(),
        body('eventDate').optional().isDate(),
        body('startTime').optional().matches(/^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/),
        body('endTime').optional().matches(/^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/),
        body('venueName').optional().trim(),
        body('venueAddress').optional().trim(),
        body('maxParticipants').optional().isInt({ min: 1, max: 100 }),
        body('fee').optional().isFloat({ min: 0 })
    ],
    validate,
    async (req, res) => {
        try {
            const { eventId } = req.params;

            const [existingEvent] = await db.query(
                'SELECT * FROM events WHERE id = ? AND franchisee_id = ?',
                [eventId, req.franchiseeId]
            );

            if (!existingEvent || existingEvent.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Event not found'
                });
            }

            const updateFields = {};
            const allowedFields = [
                'title', 'description', 'purpose', 'eventDate', 'startTime', 'endTime',
                'venueName', 'venueAddress', 'venueMapUrl', 'maxParticipants', 'fee',
                'feeDescription', 'categoryId', 'ageMin', 'ageMax', 'genderRestriction', 'tags'
            ];

            allowedFields.forEach(field => {
                if (req.body[field] !== undefined) {
                    if (field === 'tags') {
                        updateFields[field] = JSON.stringify(req.body[field]);
                    } else {
                        updateFields[field] = req.body[field];
                    }
                }
            });

            if (req.file) {
                updateFields.main_image_url = `/uploads/events/${req.file.filename}`;
            }

            const setClause = Object.keys(updateFields)
                .map(key => `${key} = ?`)
                .join(', ');

            if (setClause) {
                await db.query(
                    `UPDATE events SET ${setClause} WHERE id = ?`,
                    [...Object.values(updateFields), eventId]
                );
            }

            res.json({
                success: true,
                message: 'Event updated successfully'
            });
        } catch (error) {
            console.error('Error updating event:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to update event'
            });
        }
    }
);

router.post('/publish/:eventId', verifyToken, isFranchisee, async (req, res) => {
    try {
        const { eventId } = req.params;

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

        await db.query(
            `UPDATE events SET status = 'published', publish_date = NOW() WHERE id = ?`,
            [eventId]
        );

        res.json({
            success: true,
            message: 'Event published successfully'
        });
    } catch (error) {
        console.error('Error publishing event:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to publish event'
        });
    }
});

router.post('/cancel/:eventId',
    verifyToken,
    isFranchisee,
    [body('reason').notEmpty()],
    validate,
    async (req, res) => {
        try {
            const { eventId } = req.params;
            const { reason } = req.body;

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

            await db.query(
                `UPDATE events SET status = 'cancelled', cancellation_reason = ? WHERE id = ?`,
                [reason, eventId]
            );

            res.json({
                success: true,
                message: 'Event cancelled successfully'
            });
        } catch (error) {
            console.error('Error cancelling event:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to cancel event'
            });
        }
    }
);

router.get('/participants/:eventId', verifyToken, isFranchisee, async (req, res) => {
    try {
        const { eventId } = req.params;

        const [event] = await db.query(
            'SELECT id FROM events WHERE id = ? AND franchisee_id = ?',
            [eventId, req.franchiseeId]
        );

        if (!event || event.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Event not found'
            });
        }

        const participants = await db.query(
            `SELECT * FROM event_participants
             WHERE event_id = ?
             ORDER BY created_at DESC`,
            [eventId]
        );

        res.json({
            success: true,
            data: participants
        });
    } catch (error) {
        console.error('Error fetching participants:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch participants'
        });
    }
});

module.exports = router;