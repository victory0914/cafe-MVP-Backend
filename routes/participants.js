const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const db = require('../config/database');
const { validate } = require('../middleware/validation');
const { sendEmail } = require('../utils/email');
const crypto = require('crypto');

router.post('/book',
    [
        body('eventId').isInt(),
        body('name').notEmpty().trim(),
        body('email').isEmail().normalizeEmail(),
        body('phone').notEmpty().trim(),
        body('participantCount').isInt({ min: 1, max: 10 }),
        body('gender').optional().isIn(['male', 'female', 'other', 'prefer_not_say'])
    ],
    validate,
    async (req, res) => {
        try {
            const {
                eventId,
                name,
                nameKana,
                email,
                phone,
                participantCount,
                gender,
                message
            } = req.body;

            const [event] = await db.query(
                `SELECT
                    e.*,
                    f.representative_name as organizer_name,
                    f.line_official_url,
                    m.name as municipality_name
                 FROM events e
                 JOIN franchisees f ON e.franchisee_id = f.id
                 JOIN municipalities m ON e.municipality_id = m.id
                 WHERE e.id = ? AND e.status = 'published'`,
                [eventId]
            );

            if (!event || event.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Event not found'
                });
            }

            const eventData = event[0];

            if (eventData.current_participants + participantCount > eventData.max_participants) {
                return res.status(400).json({
                    success: false,
                    message: 'Not enough available spots'
                });
            }

            const eventDate = new Date(eventData.event_date);
            const now = new Date();
            if (eventDate < now) {
                return res.status(400).json({
                    success: false,
                    message: 'Cannot book past events'
                });
            }

            const confirmationToken = crypto.randomBytes(16).toString('hex');

            await db.transaction(async (connection) => {
                const [result] = await connection.execute(
                    `INSERT INTO event_participants
                     (event_id, name, name_furigana, gender, email, phone,
                      participant_count, message, confirmation_token, status)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
                    [eventId, name, nameKana, gender, email, phone,
                     participantCount, message, confirmationToken]
                );

                await connection.execute(
                    'UPDATE events SET current_participants = current_participants + ? WHERE id = ?',
                    [participantCount, eventId]
                );

                const bookingData = {
                    participantName: name,
                    eventTitle: eventData.title,
                    eventDate: eventData.event_date,
                    eventTime: eventData.start_time,
                    venue: eventData.venue_name,
                    venueAddress: eventData.venue_address,
                    fee: eventData.fee,
                    participantCount,
                    organizerName: eventData.organizer_name,
                    lineUrl: eventData.line_official_url,
                    confirmationUrl: `${process.env.FRONTEND_URL}/confirm-booking?token=${confirmationToken}`,
                    municipalityName: eventData.municipality_name
                };

                await sendEmail({
                    to: email,
                    subject: `【予約確認】${eventData.title}`,
                    template: 'booking-confirmation',
                    data: bookingData
                });

                await sendEmail({
                    to: eventData.organizer_email,
                    subject: `【新規予約】${eventData.title}`,
                    template: 'new-booking-notification',
                    data: {
                        ...bookingData,
                        participantEmail: email,
                        participantPhone: phone,
                        participantMessage: message
                    }
                });
            });

            res.status(201).json({
                success: true,
                message: 'Booking successful. Please check your email for confirmation.',
                data: {
                    confirmationToken,
                    lineUrl: eventData.line_official_url
                }
            });
        } catch (error) {
            console.error('Booking error:', error);
            res.status(500).json({
                success: false,
                message: 'Booking failed'
            });
        }
    }
);

router.post('/confirm',
    [body('token').notEmpty()],
    validate,
    async (req, res) => {
        try {
            const { token } = req.body;

            const [participant] = await db.query(
                'SELECT * FROM event_participants WHERE confirmation_token = ?',
                [token]
            );

            if (!participant || participant.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Invalid confirmation token'
                });
            }

            if (participant[0].status === 'confirmed') {
                return res.status(400).json({
                    success: false,
                    message: 'Booking already confirmed'
                });
            }

            await db.query(
                `UPDATE event_participants
                 SET status = 'confirmed', confirmed_at = NOW()
                 WHERE id = ?`,
                [participant[0].id]
            );

            res.json({
                success: true,
                message: 'Booking confirmed successfully'
            });
        } catch (error) {
            console.error('Confirmation error:', error);
            res.status(500).json({
                success: false,
                message: 'Confirmation failed'
            });
        }
    }
);

router.post('/cancel',
    [
        body('token').notEmpty(),
        body('reason').optional().trim()
    ],
    validate,
    async (req, res) => {
        try {
            const { token, reason } = req.body;

            const [participant] = await db.query(
                `SELECT p.*, e.event_date, e.start_time, e.title
                 FROM event_participants p
                 JOIN events e ON p.event_id = e.id
                 WHERE p.confirmation_token = ?`,
                [token]
            );

            if (!participant || participant.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: 'Invalid cancellation token'
                });
            }

            if (participant[0].status === 'cancelled') {
                return res.status(400).json({
                    success: false,
                    message: 'Booking already cancelled'
                });
            }

            const eventDateTime = new Date(
                participant[0].event_date + ' ' + participant[0].start_time
            );
            const now = new Date();
            const hoursUntilEvent = (eventDateTime - now) / (1000 * 60 * 60);

            const cancellationHours = 3;
            if (hoursUntilEvent < cancellationHours) {
                return res.status(400).json({
                    success: false,
                    message: `Cancellation must be made at least ${cancellationHours} hours before the event`
                });
            }

            await db.transaction(async (connection) => {
                await connection.execute(
                    `UPDATE event_participants
                     SET status = 'cancelled',
                         cancelled_at = NOW(),
                         cancellation_reason = ?
                     WHERE id = ?`,
                    [reason || 'User cancelled', participant[0].id]
                );

                await connection.execute(
                    `UPDATE events
                     SET current_participants = current_participants - ?
                     WHERE id = ?`,
                    [participant[0].participant_count, participant[0].event_id]
                );

                await sendEmail({
                    to: participant[0].email,
                    subject: `【キャンセル確認】${participant[0].title}`,
                    template: 'booking-cancellation',
                    data: {
                        participantName: participant[0].name,
                        eventTitle: participant[0].title,
                        eventDate: participant[0].event_date
                    }
                });
            });

            res.json({
                success: true,
                message: 'Booking cancelled successfully'
            });
        } catch (error) {
            console.error('Cancellation error:', error);
            res.status(500).json({
                success: false,
                message: 'Cancellation failed'
            });
        }
    }
);

module.exports = router;