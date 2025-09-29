const express = require('express');
const router = express.Router();
const Stripe = require('stripe');
const { body } = require('express-validator');
const db = require('../config/database');
const { validate } = require('../middleware/validation');
const { verifyToken, isFranchisee } = require('../middleware/auth');
const { sendEmail } = require('../utils/email');

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

router.post('/franchise-application',
    [
        body('name').notEmpty().trim(),
        body('email').isEmail().normalizeEmail(),
        body('phone').notEmpty().trim(),
        body('municipalityId').isInt(),
        body('companyName').optional().trim(),
        body('address').notEmpty().trim()
    ],
    validate,
    async (req, res) => {
        try {
            const {
                name,
                email,
                phone,
                municipalityId,
                companyName,
                address
            } = req.body;

            const [municipality] = await db.query(
                `SELECT m.*, p.name as prefecture_name,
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

            if (municipality[0].available_slots <= 0) {
                return res.status(400).json({
                    success: false,
                    message: 'No available franchise slots in this area'
                });
            }

            const customer = await stripe.customers.create({
                email,
                name,
                phone,
                metadata: {
                    municipality_id: municipalityId,
                    municipality_name: municipality[0].name,
                    prefecture_name: municipality[0].prefecture_name
                }
            });

            const paymentIntent = await stripe.paymentIntents.create({
                amount: Math.round(municipality[0].franchise_fee * 100),
                currency: 'jpy',
                customer: customer.id,
                metadata: {
                    type: 'franchise_fee',
                    municipality_id: municipalityId,
                    applicant_name: name,
                    applicant_email: email
                }
            });

            await sendEmail({
                to: email,
                template: 'franchise-application',
                data: {
                    name,
                    municipalityName: municipality[0].name,
                    franchiseFee: municipality[0].franchise_fee,
                    monthlyRoyalty: municipality[0].monthly_royalty
                }
            });

            res.json({
                success: true,
                message: 'Application submitted successfully',
                data: {
                    clientSecret: paymentIntent.client_secret,
                    customerId: customer.id,
                    franchiseFee: municipality[0].franchise_fee,
                    monthlyRoyalty: municipality[0].monthly_royalty
                }
            });
        } catch (error) {
            console.error('Franchise application error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to submit application'
            });
        }
    }
);

router.post('/create-subscription',
    verifyToken,
    isFranchisee,
    async (req, res) => {
        try {
            const { paymentMethodId } = req.body;

            if (!req.franchisee.stripe_customer_id) {
                return res.status(400).json({
                    success: false,
                    message: 'No Stripe customer found'
                });
            }

            await stripe.paymentMethods.attach(paymentMethodId, {
                customer: req.franchisee.stripe_customer_id,
            });

            await stripe.customers.update(req.franchisee.stripe_customer_id, {
                invoice_settings: {
                    default_payment_method: paymentMethodId,
                },
            });

            const [municipality] = await db.query(
                'SELECT monthly_royalty FROM municipalities WHERE id = ?',
                [req.franchisee.municipality_id]
            );

            const priceData = {
                unit_amount: Math.round(municipality[0].monthly_royalty * 100),
                currency: 'jpy',
                recurring: { interval: 'month' },
                product_data: {
                    name: 'カフェ会＠！月額ロイヤリティ',
                    metadata: {
                        franchisee_id: req.franchiseeId.toString()
                    }
                }
            };

            const subscription = await stripe.subscriptions.create({
                customer: req.franchisee.stripe_customer_id,
                items: [{ price_data: priceData }],
                metadata: {
                    franchisee_id: req.franchiseeId.toString(),
                    municipality_id: req.franchisee.municipality_id.toString()
                }
            });

            await db.query(
                'UPDATE franchisees SET stripe_subscription_id = ? WHERE id = ?',
                [subscription.id, req.franchiseeId]
            );

            res.json({
                success: true,
                message: 'Subscription created successfully',
                data: {
                    subscriptionId: subscription.id,
                    status: subscription.status
                }
            });
        } catch (error) {
            console.error('Subscription creation error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to create subscription'
            });
        }
    }
);

router.post('/cancel-subscription',
    verifyToken,
    isFranchisee,
    async (req, res) => {
        try {
            if (!req.franchisee.stripe_subscription_id) {
                return res.status(400).json({
                    success: false,
                    message: 'No active subscription found'
                });
            }

            const subscription = await stripe.subscriptions.update(
                req.franchisee.stripe_subscription_id,
                { cancel_at_period_end: true }
            );

            res.json({
                success: true,
                message: 'Subscription will be cancelled at the end of the billing period',
                data: {
                    cancelAt: new Date(subscription.cancel_at * 1000).toISOString()
                }
            });
        } catch (error) {
            console.error('Subscription cancellation error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to cancel subscription'
            });
        }
    }
);

router.get('/payment-history',
    verifyToken,
    isFranchisee,
    async (req, res) => {
        try {
            const payments = await db.query(
                `SELECT * FROM payments
                 WHERE franchisee_id = ?
                 ORDER BY created_at DESC
                 LIMIT 50`,
                [req.franchiseeId]
            );

            res.json({
                success: true,
                data: payments
            });
        } catch (error) {
            console.error('Error fetching payment history:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to fetch payment history'
            });
        }
    }
);

router.post('/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
    const sig = req.headers['stripe-signature'];
    let event;

    try {
        event = stripe.webhooks.constructEvent(
            req.body,
            sig,
            process.env.STRIPE_WEBHOOK_SECRET
        );
    } catch (err) {
        console.error('Webhook signature verification failed:', err);
        return res.status(400).send(`Webhook Error: ${err.message}`);
    }

    try {
        switch (event.type) {
            case 'payment_intent.succeeded':
                await handlePaymentSuccess(event.data.object);
                break;

            case 'invoice.payment_succeeded':
                await handleInvoicePaymentSuccess(event.data.object);
                break;

            case 'customer.subscription.deleted':
                await handleSubscriptionDeleted(event.data.object);
                break;

            case 'customer.subscription.updated':
                await handleSubscriptionUpdated(event.data.object);
                break;

            default:
                console.log(`Unhandled event type ${event.type}`);
        }

        res.json({ received: true });
    } catch (error) {
        console.error('Webhook processing error:', error);
        res.status(500).json({ error: 'Webhook processing failed' });
    }
});

async function handlePaymentSuccess(paymentIntent) {
    if (paymentIntent.metadata.type === 'franchise_fee') {
        const [user] = await db.query(
            'SELECT id FROM users WHERE email = ?',
            [paymentIntent.metadata.applicant_email]
        );

        if (user && user.length > 0) {
            await db.query(
                `UPDATE franchisees
                 SET franchise_fee_paid = TRUE,
                     franchise_fee_paid_at = NOW(),
                     stripe_customer_id = ?
                 WHERE user_id = ?`,
                [paymentIntent.customer, user[0].id]
            );

            await db.query(
                `INSERT INTO payments
                 (franchisee_id, type, amount, currency, status, stripe_payment_id, paid_at)
                 SELECT id, 'franchise_fee', ?, 'JPY', 'completed', ?, NOW()
                 FROM franchisees WHERE user_id = ?`,
                [paymentIntent.amount / 100, paymentIntent.id, user[0].id]
            );
        }
    }
}

async function handleInvoicePaymentSuccess(invoice) {
    if (invoice.subscription_metadata && invoice.subscription_metadata.franchisee_id) {
        await db.query(
            `INSERT INTO payments
             (franchisee_id, type, amount, currency, status, stripe_invoice_id, paid_at, receipt_url)
             VALUES (?, 'monthly_royalty', ?, 'JPY', 'completed', ?, NOW(), ?)`,
            [
                invoice.subscription_metadata.franchisee_id,
                invoice.amount_paid / 100,
                invoice.id,
                invoice.hosted_invoice_url
            ]
        );
    }
}

async function handleSubscriptionDeleted(subscription) {
    if (subscription.metadata.franchisee_id) {
        await db.query(
            `UPDATE franchisees
             SET stripe_subscription_id = NULL,
                 status = 'suspended'
             WHERE id = ?`,
            [subscription.metadata.franchisee_id]
        );
    }
}

async function handleSubscriptionUpdated(subscription) {
    if (subscription.metadata.franchisee_id) {
        const status = subscription.status === 'active' ? 'active' : 'suspended';
        await db.query(
            'UPDATE franchisees SET status = ? WHERE id = ?',
            [status, subscription.metadata.franchisee_id]
        );
    }
}

router.post('/update-payment-method',
    verifyToken,
    isFranchisee,
    [body('paymentMethodId').notEmpty()],
    validate,
    async (req, res) => {
        try {
            const { paymentMethodId } = req.body;

            await stripe.paymentMethods.attach(paymentMethodId, {
                customer: req.franchisee.stripe_customer_id,
            });

            await stripe.customers.update(req.franchisee.stripe_customer_id, {
                invoice_settings: {
                    default_payment_method: paymentMethodId,
                },
            });

            res.json({
                success: true,
                message: 'Payment method updated successfully'
            });
        } catch (error) {
            console.error('Payment method update error:', error);
            res.status(500).json({
                success: false,
                message: 'Failed to update payment method'
            });
        }
    }
);

module.exports = router;