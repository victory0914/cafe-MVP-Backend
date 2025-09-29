const jwt = require('jsonwebtoken');
const db = require('../config/database');

const verifyToken = (req, res, next) => {
    const token = req.headers['authorization']?.split(' ')[1];

    if (!token) {
        return res.status(403).json({
            success: false,
            message: 'No token provided'
        });
    }

    jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
        if (err) {
            return res.status(401).json({
                success: false,
                message: 'Failed to authenticate token'
            });
        }

        req.userId = decoded.id;
        req.userType = decoded.userType;
        next();
    });
};

const isAdmin = async (req, res, next) => {
    try {
        if (req.userType !== 'admin') {
            return res.status(403).json({
                success: false,
                message: 'Admin access required'
            });
        }
        next();
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Error checking admin status'
        });
    }
};

const isFranchisee = async (req, res, next) => {
    try {
        if (req.userType !== 'franchisee' && req.userType !== 'admin') {
            return res.status(403).json({
                success: false,
                message: 'Franchisee access required'
            });
        }

        if (req.userType === 'franchisee') {
            const [franchisee] = await db.query(
                'SELECT * FROM franchisees WHERE user_id = ? AND status = ?',
                [req.userId, 'active']
            );

            if (!franchisee || franchisee.length === 0) {
                return res.status(403).json({
                    success: false,
                    message: 'Active franchisee account required'
                });
            }

            req.franchiseeId = franchisee[0].id;
            req.franchisee = franchisee[0];
        }

        next();
    } catch (error) {
        res.status(500).json({
            success: false,
            message: 'Error checking franchisee status'
        });
    }
};

const optionalAuth = (req, res, next) => {
    const token = req.headers['authorization']?.split(' ')[1];

    if (!token) {
        return next();
    }

    jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
        if (!err) {
            req.userId = decoded.id;
            req.userType = decoded.userType;
        }
        next();
    });
};

module.exports = {
    verifyToken,
    isAdmin,
    isFranchisee,
    optionalAuth
};