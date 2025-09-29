const nodemailer = require('nodemailer');
const db = require('../config/database');

const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT,
    secure: false,
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASSWORD
    }
});

const emailTemplates = {
    'verification': {
        subject: '【カフェ会＠！】メールアドレスの確認',
        html: (data) => `
            <div style="font-family: 'Hiragino Kaku Gothic Pro', 'メイリオ', sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>メールアドレスの確認</h2>
                <p>${data.name} 様</p>
                <p>カフェ会＠！へのご登録ありがとうございます。</p>
                <p>以下のリンクをクリックして、メールアドレスを確認してください。</p>
                <a href="${data.verificationUrl}" style="display: inline-block; padding: 10px 20px; background-color: #007bff; color: white; text-decoration: none; border-radius: 5px;">メールアドレスを確認</a>
                <p>このリンクは24時間有効です。</p>
                <hr>
                <p>カフェ会＠！事務局</p>
            </div>
        `
    },
    'booking-confirmation': {
        subject: (data) => `【予約確認】${data.eventTitle}`,
        html: (data) => `
            <div style="font-family: 'Hiragino Kaku Gothic Pro', 'メイリオ', sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>ご予約ありがとうございます</h2>
                <p>${data.participantName} 様</p>
                <p>以下の内容でご予約を承りました。</p>
                <div style="background-color: #f5f5f5; padding: 20px; border-radius: 5px; margin: 20px 0;">
                    <h3>${data.eventTitle}</h3>
                    <p><strong>開催日：</strong>${new Date(data.eventDate).toLocaleDateString('ja-JP')}</p>
                    <p><strong>開始時間：</strong>${data.eventTime}</p>
                    <p><strong>会場：</strong>${data.venue}</p>
                    <p><strong>住所：</strong>${data.venueAddress}</p>
                    <p><strong>参加費：</strong>¥${data.fee}</p>
                    <p><strong>参加人数：</strong>${data.participantCount}名</p>
                    <p><strong>主催者：</strong>${data.organizerName}</p>
                </div>
                ${data.lineUrl ? `
                    <p><strong>LINE公式アカウント：</strong></p>
                    <a href="${data.lineUrl}" style="display: inline-block; padding: 10px 20px; background-color: #00B900; color: white; text-decoration: none; border-radius: 5px;">LINEで連絡</a>
                ` : ''}
                <h3>キャンセルポリシー</h3>
                <p>キャンセルされる場合は、開始時間の3時間前までにご連絡ください。</p>
                <hr>
                <p>カフェ会＠！事務局</p>
            </div>
        `
    },
    'booking-cancellation': {
        subject: (data) => `【キャンセル確認】${data.eventTitle}`,
        html: (data) => `
            <div style="font-family: 'Hiragino Kaku Gothic Pro', 'メイリオ', sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>キャンセル完了のお知らせ</h2>
                <p>${data.participantName} 様</p>
                <p>以下のイベントのキャンセルが完了しました。</p>
                <div style="background-color: #f5f5f5; padding: 20px; border-radius: 5px; margin: 20px 0;">
                    <h3>${data.eventTitle}</h3>
                    <p><strong>開催日：</strong>${new Date(data.eventDate).toLocaleDateString('ja-JP')}</p>
                </div>
                <p>またのご参加をお待ちしております。</p>
                <hr>
                <p>カフェ会＠！事務局</p>
            </div>
        `
    },
    'new-booking-notification': {
        subject: (data) => `【新規予約】${data.eventTitle}`,
        html: (data) => `
            <div style="font-family: 'Hiragino Kaku Gothic Pro', 'メイリオ', sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>新規予約のお知らせ</h2>
                <p>${data.organizerName} 様</p>
                <p>イベントに新規予約がありました。</p>
                <div style="background-color: #f5f5f5; padding: 20px; border-radius: 5px; margin: 20px 0;">
                    <h3>予約者情報</h3>
                    <p><strong>お名前：</strong>${data.participantName}</p>
                    <p><strong>メール：</strong>${data.participantEmail}</p>
                    <p><strong>電話番号：</strong>${data.participantPhone}</p>
                    <p><strong>参加人数：</strong>${data.participantCount}名</p>
                    ${data.participantMessage ? `<p><strong>メッセージ：</strong>${data.participantMessage}</p>` : ''}
                </div>
                <p>マイページから詳細を確認してください。</p>
                <hr>
                <p>カフェ会＠！事務局</p>
            </div>
        `
    },
    'password-reset': {
        subject: '【カフェ会＠！】パスワードリセット',
        html: (data) => `
            <div style="font-family: 'Hiragino Kaku Gothic Pro', 'メイリオ', sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>パスワードリセット</h2>
                <p>パスワードリセットのリクエストを受け付けました。</p>
                <p>以下のリンクをクリックして、新しいパスワードを設定してください。</p>
                <a href="${data.resetUrl}" style="display: inline-block; padding: 10px 20px; background-color: #007bff; color: white; text-decoration: none; border-radius: 5px;">パスワードをリセット</a>
                <p>このリンクは1時間有効です。</p>
                <p>このリクエストに心当たりがない場合は、このメールを無視してください。</p>
                <hr>
                <p>カフェ会＠！事務局</p>
            </div>
        `
    },
    'franchise-application': {
        subject: '【カフェ会＠！】加盟申込受付のお知らせ',
        html: (data) => `
            <div style="font-family: 'Hiragino Kaku Gothic Pro', 'メイリオ', sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>加盟申込を受け付けました</h2>
                <p>${data.name} 様</p>
                <p>このたびは、カフェ会＠！への加盟申込をいただき、誠にありがとうございます。</p>
                <div style="background-color: #f5f5f5; padding: 20px; border-radius: 5px; margin: 20px 0;">
                    <h3>申込内容</h3>
                    <p><strong>申込日：</strong>${new Date().toLocaleDateString('ja-JP')}</p>
                    <p><strong>地域：</strong>${data.municipalityName}</p>
                    <p><strong>加盟金：</strong>¥${data.franchiseFee.toLocaleString()}</p>
                    <p><strong>月額ロイヤリティ：</strong>¥${data.monthlyRoyalty.toLocaleString()}</p>
                </div>
                <h3>今後の流れ</h3>
                <ol>
                    <li>本人確認書類のご提出</li>
                    <li>オンライン面談の実施</li>
                    <li>加盟金のお支払い</li>
                    <li>加盟承認・マイページ発行</li>
                </ol>
                <p>詳細については、別途ご連絡させていただきます。</p>
                <hr>
                <p>カフェ会＠！事務局</p>
            </div>
        `
    },
    'franchise-approved': {
        subject: '【カフェ会＠！】加盟承認のお知らせ',
        html: (data) => `
            <div style="font-family: 'Hiragino Kaku Gothic Pro', 'メイリオ', sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>加盟が承認されました</h2>
                <p>${data.name} 様</p>
                <p>おめでとうございます！カフェ会＠！への加盟が正式に承認されました。</p>
                <div style="background-color: #f5f5f5; padding: 20px; border-radius: 5px; margin: 20px 0;">
                    <h3>ログイン情報</h3>
                    <p><strong>加盟番号：</strong>${data.franchiseNumber}</p>
                    <p><strong>ログインURL：</strong>${data.loginUrl}</p>
                    <p><strong>メールアドレス：</strong>${data.email}</p>
                    <p><strong>初期パスワード：</strong>${data.password}</p>
                    <p style="color: red;">※セキュリティのため、初回ログイン時にパスワードを変更してください。</p>
                </div>
                <p>マイページから、イベントの作成・管理ができます。</p>
                <p>ご不明な点がございましたら、お気軽にお問い合わせください。</p>
                <hr>
                <p>カフェ会＠！事務局</p>
            </div>
        `
    },
    'monthly-royalty': {
        subject: '【カフェ会＠！】月額ロイヤリティのご請求',
        html: (data) => `
            <div style="font-family: 'Hiragino Kaku Gothic Pro', 'メイリオ', sans-serif; max-width: 600px; margin: 0 auto;">
                <h2>月額ロイヤリティのご請求</h2>
                <p>${data.name} 様</p>
                <p>${data.month}分の月額ロイヤリティをご請求させていただきます。</p>
                <div style="background-color: #f5f5f5; padding: 20px; border-radius: 5px; margin: 20px 0;">
                    <h3>請求内容</h3>
                    <p><strong>請求月：</strong>${data.month}</p>
                    <p><strong>金額：</strong>¥${data.amount.toLocaleString()}</p>
                    <p><strong>決済予定日：</strong>${data.paymentDate}</p>
                </div>
                <p>ご登録のクレジットカードから自動で決済されます。</p>
                <p>決済方法を変更される場合は、マイページから設定してください。</p>
                <hr>
                <p>カフェ会＠！事務局</p>
            </div>
        `
    }
};

const sendEmail = async ({ to, subject, template, data }) => {
    try {
        let emailSubject = subject;
        let emailHtml = '';

        if (template && emailTemplates[template]) {
            const templateData = emailTemplates[template];
            emailSubject = typeof templateData.subject === 'function'
                ? templateData.subject(data)
                : templateData.subject;
            emailHtml = templateData.html(data);
        } else {
            emailHtml = `<p>${data.message || ''}</p>`;
        }

        const mailOptions = {
            from: `${process.env.SMTP_FROM_NAME} <${process.env.SMTP_FROM}>`,
            to,
            subject: emailSubject,
            html: emailHtml
        };

        const info = await transporter.sendMail(mailOptions);

        await db.query(
            `INSERT INTO email_logs (recipient_email, subject, status, sent_at)
             VALUES (?, ?, 'sent', NOW())`,
            [to, emailSubject]
        );

        return { success: true, messageId: info.messageId };
    } catch (error) {
        console.error('Email sending error:', error);

        await db.query(
            `INSERT INTO email_logs (recipient_email, subject, status, error_message)
             VALUES (?, ?, 'failed', ?)`,
            [to, subject, error.message]
        );

        throw error;
    }
};

const sendBulkEmail = async (recipients, subject, template, data) => {
    const results = [];

    for (const recipient of recipients) {
        try {
            const result = await sendEmail({
                to: recipient.email,
                subject,
                template,
                data: { ...data, ...recipient }
            });
            results.push({ email: recipient.email, ...result });
        } catch (error) {
            results.push({ email: recipient.email, success: false, error: error.message });
        }
    }

    return results;
};

module.exports = {
    sendEmail,
    sendBulkEmail
};