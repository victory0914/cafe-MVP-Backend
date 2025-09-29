// Mock database for development - no external dependencies
const mockDb = require('../database/mockDatabase');

console.log('Using mock database for development');

module.exports = {
    // Mock database interface that matches the original API
    pool: null, // Not needed for mock

    query: async (sql, params = []) => {
        // Simple SQL-to-mock-db translation for basic queries
        console.log('Mock query:', sql, params);

        // Handle common SQL patterns
        if (sql.includes('SELECT * FROM prefectures')) {
            return await mockDb.read('prefectures');
        }
        if (sql.includes('SELECT * FROM municipalities')) {
            if (sql.includes('WHERE prefecture_id')) {
                const prefectureId = params[0];
                const municipalities = await mockDb.read('municipalities');
                return municipalities.filter(m => m.prefectureId === prefectureId);
            }
            return await mockDb.read('municipalities');
        }
        if (sql.includes('SELECT * FROM events')) {
            return await mockDb.read('events');
        }
        if (sql.includes('INSERT INTO users')) {
            let userData;
            if (params.length === 4) {
                // Registration with verification token
                const [email, hashedPassword, userType, verificationToken] = params;
                userData = {
                    email,
                    password_hash: hashedPassword,
                    user_type: userType,
                    verification_token: verificationToken,
                    is_verified: false
                };
            } else {
                // Original format
                const [email, password, userType, name, phone] = params;
                userData = {
                    email, password, userType, name, phone,
                    isVerified: false
                };
            }
            const result = await mockDb.insert('users', userData);
            return [{ insertId: result.id, affectedRows: 1 }];
        }
        if (sql.includes('INSERT INTO franchisees')) {
            const [userId, franchiseNumber, representativeName, phone, municipalityId] = params;
            const result = await mockDb.insert('franchisees', {
                user_id: userId,
                franchise_number: franchiseNumber,
                representative_name: representativeName,
                phone,
                municipality_id: municipalityId
            });
            return [{ insertId: result.id, affectedRows: 1 }];
        }
        if (sql.includes('SELECT') && sql.includes('users') && sql.includes('email')) {
            const email = params[0];
            const user = await mockDb.findOne('users', { email });
            return [user ? [user] : []];
        }

        // Default response for unhandled queries
        return [];
    },

    transaction: async (callback) => {
        // Mock transaction - just execute the callback
        try {
            const mockConnection = {
                execute: module.exports.query,
                query: module.exports.query
            };
            return await callback(mockConnection);
        } catch (error) {
            throw error;
        }
    }
};