const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body } = require('express-validator');
const db = require('../config/database');
const { validate } = require('../middleware/validation');
const { sendEmail } = require('../utils/email');
const crypto = require('crypto');

const generateToken = (user) => {
    return jwt.sign(
        { id: user.id, userType: user.user_type },
        process.env.JWT_SECRET,
        { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );
};

router.post('/register',
    [
        body('email').isEmail().normalizeEmail(),
        body('password').isLength({ min: 8 }),
        body('userType').isIn(['franchisee', 'participant']),
        body('name').notEmpty().trim(),
        body('phone').notEmpty().trim()
    ],
    validate,
    async (req, res) => {
        try {
            const { email, password, userType, name, phone } = req.body;

            const [existingUser] = await db.query(
                'SELECT id FROM users WHERE email = ?',
                [email]
            );

            if (existingUser && existingUser.length > 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Email already registered'
                });
            }

            const hashedPassword = await bcrypt.hash(password, 10);
            const verificationToken = crypto.randomBytes(32).toString('hex');

            await db.transaction(async (connection) => {
                const [userResult] = await connection.execute(
                    'INSERT INTO users (email, password_hash, user_type, verification_token) VALUES (?, ?, ?, ?)',
                    [email, hashedPassword, userType, verificationToken]
                );

                const userId = userResult.insertId;

                if (userType === 'franchisee') {
                    const franchiseNumber = 'FC' + Date.now();
                    await connection.execute(
                        'INSERT INTO franchisees (user_id, franchise_number, representative_name, phone, municipality_id) VALUES (?, ?, ?, ?, ?)',
                        [userId, franchiseNumber, name, phone, 1]
                    );
                }

                await sendEmail({
                    to: email,
                    subject: 'メールアドレスの確認',
                    template: 'verification',
                    data: {
                        name,
                        verificationUrl: `${process.env.FRONTEND_URL}/verify-email?token=${verificationToken}`
                    }
                });
            });

            res.status(201).json({
                success: true,
                message: 'Registration successful. Please check your email for verification.'
            });
        } catch (error) {
            console.error('Registration error:', error);
            res.status(500).json({
                success: false,
                message: 'Registration failed'
            });
        }
    }
);

router.post('/login',
    [
        body('email').isEmail().normalizeEmail(),
        body('password').notEmpty()
    ],
    validate,
    async (req, res) => {
        try {
            const { email, password } = req.body;

            const [users] = await db.query(
                'SELECT * FROM users WHERE email = ?',
                [email]
            );

            if (!users || users.length === 0) {
                return res.status(401).json({
                    success: false,
                    message: 'Invalid credentials'
                });
            }

            const user = users[0];

            if (!user.is_active) {
                return res.status(403).json({
                    success: false,
                    message: 'Account is deactivated'
                });
            }

            const isPasswordValid = await bcrypt.compare(password, user.password_hash);
            if (!isPasswordValid) {
                return res.status(401).json({
                    success: false,
                    message: 'Invalid credentials'
                });
            }

            await db.query(
                'UPDATE users SET last_login = NOW() WHERE id = ?',
                [user.id]
            );

            const token = generateToken(user);

            let userData = {
                id: user.id,
                email: user.email,
                userType: user.user_type,
                isVerified: user.is_verified
            };

            if (user.user_type === 'franchisee') {
                const [franchisee] = await db.query(
                    'SELECT * FROM franchisees WHERE user_id = ?',
                    [user.id]
                );
                if (franchisee && franchisee.length > 0) {
                    userData.franchisee = franchisee[0];
                }
            }

            res.json({
                success: true,
                token,
                user: userData
            });
        } catch (error) {
            console.error('Login error:', error);
            res.status(500).json({
                success: false,
                message: 'Login failed'
            });
        }
    }
);

router.post('/verify-email',
    [body('token').notEmpty()],
    validate,
    async (req, res) => {
        try {
            const { token } = req.body;

            const [users] = await db.query(
                'SELECT id FROM users WHERE verification_token = ?',
                [token]
            );

            if (!users || users.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid verification token'
                });
            }

            await db.query(
                'UPDATE users SET is_verified = TRUE, verification_token = NULL WHERE id = ?',
                [users[0].id]
            );

            res.json({
                success: true,
                message: 'Email verified successfully'
            });
        } catch (error) {
            console.error('Email verification error:', error);
            res.status(500).json({
                success: false,
                message: 'Email verification failed'
            });
        }
    }
);

router.post('/forgot-password',
    [body('email').isEmail().normalizeEmail()],
    validate,
    async (req, res) => {
        try {
            const { email } = req.body;

            const [users] = await db.query(
                'SELECT id, email FROM users WHERE email = ?',
                [email]
            );

            if (!users || users.length === 0) {
                return res.json({
                    success: true,
                    message: 'If the email exists, a password reset link has been sent'
                });
            }

            const resetToken = crypto.randomBytes(32).toString('hex');
            const resetExpires = new Date(Date.now() + 3600000);

            await db.query(
                'UPDATE users SET reset_token = ?, reset_token_expires = ? WHERE id = ?',
                [resetToken, resetExpires, users[0].id]
            );

            await sendEmail({
                to: email,
                subject: 'パスワードリセット',
                template: 'password-reset',
                data: {
                    resetUrl: `${process.env.FRONTEND_URL}/reset-password?token=${resetToken}`
                }
            });

            res.json({
                success: true,
                message: 'If the email exists, a password reset link has been sent'
            });
        } catch (error) {
            console.error('Password reset error:', error);
            res.status(500).json({
                success: false,
                message: 'Password reset request failed'
            });
        }
    }
);

router.post('/reset-password',
    [
        body('token').notEmpty(),
        body('password').isLength({ min: 8 })
    ],
    validate,
    async (req, res) => {
        try {
            const { token, password } = req.body;

            const [users] = await db.query(
                'SELECT id FROM users WHERE reset_token = ? AND reset_token_expires > NOW()',
                [token]
            );

            if (!users || users.length === 0) {
                return res.status(400).json({
                    success: false,
                    message: 'Invalid or expired reset token'
                });
            }

            const hashedPassword = await bcrypt.hash(password, 10);

            await db.query(
                'UPDATE users SET password_hash = ?, reset_token = NULL, reset_token_expires = NULL WHERE id = ?',
                [hashedPassword, users[0].id]
            );

            res.json({
                success: true,
                message: 'Password reset successful'
            });
        } catch (error) {
            console.error('Password reset error:', error);
            res.status(500).json({
                success: false,
                message: 'Password reset failed'
            });
        }
    }
);

module.exports = router;