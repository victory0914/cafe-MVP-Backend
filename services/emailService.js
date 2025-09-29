// Mock email service for development
class MockEmailService {
  constructor() {
    this.sentEmails = [];
  }

  async sendEmail(to, subject, html) {
    // Mock email sending - just log and store
    const email = {
      to,
      subject,
      html,
      sentAt: new Date().toISOString(),
      id: Date.now() + Math.random()
    };

    this.sentEmails.push(email);

    console.log('📧 Mock Email Sent:');
    console.log(`   To: ${to}`);
    console.log(`   Subject: ${subject}`);
    console.log(`   Time: ${email.sentAt}`);
    console.log('   Content:', html.substring(0, 100) + '...');

    return { success: true, messageId: email.id };
  }

  async sendVerificationEmail(email, name, token) {
    const verificationUrl = `${process.env.FRONTEND_URL}/verify-email?token=${token}`;
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #3B82F6;">カフェ会＠！メール認証</h2>
        <p>こんにちは、${name}さん</p>
        <p>アカウント登録ありがとうございます。以下のリンクをクリックしてメールアドレスを認証してください。</p>
        <p style="margin: 20px 0;">
          <a href="${verificationUrl}" style="background-color: #3B82F6; color: white; padding: 12px 24px; text-decoration: none; border-radius: 5px;">
            メールアドレスを認証する
          </a>
        </p>
        <p style="color: #666; font-size: 14px;">
          このリンクは24時間有効です。<br>
          もしこのメールに心当たりがない場合は、無視してください。
        </p>
        <hr style="margin: 30px 0;">
        <p style="color: #666; font-size: 12px;">カフェ会＠！運営チーム</p>
      </div>
    `;

    return await this.sendEmail(email, 'メールアドレスの認証', html);
  }

  async sendFranchiseApplicationConfirmation(email, name, municipalityName) {
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #3B82F6;">フランチャイズ申し込み受付完了</h2>
        <p>こんにちは、${name}さん</p>
        <p>${municipalityName}でのフランチャイズ申し込みを受け付けました。</p>
        <div style="background-color: #F3F4F6; padding: 20px; border-radius: 5px; margin: 20px 0;">
          <h3 style="color: #374151; margin-top: 0;">次のステップ</h3>
          <ul style="color: #4B5563;">
            <li>本人確認書類の提出（3営業日以内）</li>
            <li>審査（審査期間：5-7営業日）</li>
            <li>契約締結とサポート開始</li>
          </ul>
        </div>
        <p>審査結果は1週間以内にメールでお知らせいたします。</p>
        <hr style="margin: 30px 0;">
        <p style="color: #666; font-size: 12px;">カフェ会＠！運営チーム</p>
      </div>
    `;

    return await this.sendEmail(email, 'フランチャイズ申し込み受付完了', html);
  }

  async sendBookingConfirmation(email, name, eventTitle, eventDate) {
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #3B82F6;">イベント予約完了</h2>
        <p>こんにちは、${name}さん</p>
        <p>以下のイベントの予約が完了しました。</p>
        <div style="background-color: #EBF8FF; padding: 20px; border-radius: 5px; margin: 20px 0; border-left: 4px solid #3B82F6;">
          <h3 style="color: #2563EB; margin-top: 0;">${eventTitle}</h3>
          <p style="color: #1E40AF; margin: 10px 0;"><strong>日時:</strong> ${eventDate}</p>
        </div>
        <p>イベント当日をお楽しみに！</p>
        <hr style="margin: 30px 0;">
        <p style="color: #666; font-size: 12px;">カフェ会＠！運営チーム</p>
      </div>
    `;

    return await this.sendEmail(email, `イベント予約完了: ${eventTitle}`, html);
  }

  // Get all sent emails (for development testing)
  getSentEmails() {
    return this.sentEmails;
  }

  // Clear sent emails (for testing)
  clearSentEmails() {
    this.sentEmails = [];
  }
}

module.exports = new MockEmailService();