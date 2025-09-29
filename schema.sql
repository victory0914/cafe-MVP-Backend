-- Cafe Meeting Platform Database Schema
-- Multi-tenant architecture for franchise management

-- Table: prefectures (都道府県)
CREATE TABLE prefectures (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(50) NOT NULL UNIQUE,
    name_kana VARCHAR(100),
    region VARCHAR(50),
    display_order INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Table: municipalities (市区郡)
CREATE TABLE municipalities (
    id INT PRIMARY KEY AUTO_INCREMENT,
    prefecture_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    name_kana VARCHAR(200),
    municipality_code VARCHAR(10) UNIQUE,
    is_available BOOLEAN DEFAULT true,
    franchise_fee DECIMAL(10,2) DEFAULT 77000.00,
    monthly_royalty DECIMAL(10,2) DEFAULT 4400.00,
    max_franchisees INT DEFAULT 3,
    current_franchisees INT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (prefecture_id) REFERENCES prefectures(id),
    INDEX idx_prefecture (prefecture_id),
    INDEX idx_available (is_available)
);

-- Table: users (All user types)
CREATE TABLE users (
    id INT PRIMARY KEY AUTO_INCREMENT,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255),
    user_type ENUM('admin', 'franchisee', 'participant') NOT NULL,
    is_active BOOLEAN DEFAULT true,
    is_verified BOOLEAN DEFAULT false,
    verification_token VARCHAR(255),
    reset_token VARCHAR(255),
    reset_token_expires DATETIME,
    last_login DATETIME,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_email (email),
    INDEX idx_user_type (user_type)
);

-- Table: franchisees (加盟者)
CREATE TABLE franchisees (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT NOT NULL UNIQUE,
    franchise_number VARCHAR(20) UNIQUE,
    municipality_id INT NOT NULL,
    company_name VARCHAR(255),
    representative_name VARCHAR(100) NOT NULL,
    representative_furigana VARCHAR(200),
    phone VARCHAR(20) NOT NULL,
    postal_code VARCHAR(10),
    address TEXT,
    profile_image_url VARCHAR(500),
    profile_image_type ENUM('photo', 'logo', 'avatar') DEFAULT 'avatar',
    bio TEXT,
    line_official_url VARCHAR(500),
    website_url VARCHAR(500),
    instagram_url VARCHAR(500),
    twitter_url VARCHAR(500),
    identity_verified BOOLEAN DEFAULT false,
    identity_document_url VARCHAR(500),
    contract_signed_at DATETIME,
    contract_document_url VARCHAR(500),
    status ENUM('pending', 'active', 'suspended', 'cancelled') DEFAULT 'pending',
    approval_date DATETIME,
    suspension_date DATETIME,
    cancellation_date DATETIME,
    stripe_customer_id VARCHAR(255),
    stripe_subscription_id VARCHAR(255),
    franchise_fee_paid BOOLEAN DEFAULT false,
    franchise_fee_paid_at DATETIME,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (municipality_id) REFERENCES municipalities(id),
    INDEX idx_municipality (municipality_id),
    INDEX idx_status (status),
    INDEX idx_stripe (stripe_customer_id)
);

-- Table: event_categories (イベントカテゴリー)
CREATE TABLE event_categories (
    id INT PRIMARY KEY AUTO_INCREMENT,
    name VARCHAR(100) NOT NULL,
    slug VARCHAR(100) UNIQUE,
    description TEXT,
    icon VARCHAR(50),
    display_order INT,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Table: events (イベント)
CREATE TABLE events (
    id INT PRIMARY KEY AUTO_INCREMENT,
    franchisee_id INT NOT NULL,
    municipality_id INT NOT NULL,
    category_id INT,
    title VARCHAR(255) NOT NULL,
    slug VARCHAR(255),
    description TEXT,
    purpose TEXT,
    event_date DATE NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    venue_name VARCHAR(255),
    venue_address TEXT,
    venue_map_url VARCHAR(500),
    venue_latitude DECIMAL(10,8),
    venue_longitude DECIMAL(11,8),
    is_venue_confirmed BOOLEAN DEFAULT true,
    max_participants INT NOT NULL DEFAULT 10,
    current_participants INT DEFAULT 0,
    fee DECIMAL(10,2) NOT NULL,
    fee_description TEXT,
    age_min INT,
    age_max INT,
    gender_restriction ENUM('all', 'male', 'female') DEFAULT 'all',
    main_image_url VARCHAR(500),
    gallery_images JSON,
    tags JSON,
    status ENUM('draft', 'published', 'cancelled', 'completed') DEFAULT 'draft',
    publish_date DATETIME,
    cancellation_reason TEXT,
    view_count INT DEFAULT 0,
    is_featured BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (franchisee_id) REFERENCES franchisees(id),
    FOREIGN KEY (municipality_id) REFERENCES municipalities(id),
    FOREIGN KEY (category_id) REFERENCES event_categories(id),
    INDEX idx_date (event_date),
    INDEX idx_municipality_date (municipality_id, event_date),
    INDEX idx_franchisee (franchisee_id),
    INDEX idx_status (status),
    INDEX idx_slug (slug)
);

-- Table: event_participants (参加者)
CREATE TABLE event_participants (
    id INT PRIMARY KEY AUTO_INCREMENT,
    event_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    name_furigana VARCHAR(200),
    gender ENUM('male', 'female', 'other', 'prefer_not_say'),
    email VARCHAR(255),
    phone VARCHAR(20),
    participant_count INT DEFAULT 1,
    message TEXT,
    status ENUM('pending', 'confirmed', 'cancelled', 'no_show') DEFAULT 'pending',
    confirmation_token VARCHAR(100),
    confirmed_at DATETIME,
    cancelled_at DATETIME,
    cancellation_reason TEXT,
    reminder_sent BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    INDEX idx_event (event_id),
    INDEX idx_status (status),
    INDEX idx_email (email)
);

-- Table: event_reports (開催後レポート)
CREATE TABLE event_reports (
    id INT PRIMARY KEY AUTO_INCREMENT,
    event_id INT NOT NULL UNIQUE,
    actual_participants INT,
    revenue DECIMAL(10,2),
    report_text TEXT,
    photos JSON,
    issues TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
);

-- Table: reviews (レビュー)
CREATE TABLE reviews (
    id INT PRIMARY KEY AUTO_INCREMENT,
    event_id INT NOT NULL,
    participant_email VARCHAR(255),
    rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
    comment TEXT,
    is_approved BOOLEAN DEFAULT false,
    approved_at DATETIME,
    approved_by INT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
    FOREIGN KEY (approved_by) REFERENCES users(id),
    INDEX idx_event (event_id),
    INDEX idx_approved (is_approved)
);

-- Table: payments (支払い履歴)
CREATE TABLE payments (
    id INT PRIMARY KEY AUTO_INCREMENT,
    franchisee_id INT NOT NULL,
    type ENUM('franchise_fee', 'monthly_royalty', 'penalty', 'refund') NOT NULL,
    amount DECIMAL(10,2) NOT NULL,
    currency VARCHAR(3) DEFAULT 'JPY',
    status ENUM('pending', 'completed', 'failed', 'refunded') DEFAULT 'pending',
    stripe_payment_id VARCHAR(255),
    stripe_invoice_id VARCHAR(255),
    payment_method VARCHAR(50),
    description TEXT,
    due_date DATE,
    paid_at DATETIME,
    receipt_url VARCHAR(500),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (franchisee_id) REFERENCES franchisees(id),
    INDEX idx_franchisee (franchisee_id),
    INDEX idx_status (status),
    INDEX idx_type (type),
    INDEX idx_stripe (stripe_payment_id)
);

-- Table: email_templates (メールテンプレート)
CREATE TABLE email_templates (
    id INT PRIMARY KEY AUTO_INCREMENT,
    code VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    subject VARCHAR(255) NOT NULL,
    body_html TEXT NOT NULL,
    body_text TEXT,
    variables JSON,
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Table: email_logs (メール送信ログ)
CREATE TABLE email_logs (
    id INT PRIMARY KEY AUTO_INCREMENT,
    template_id INT,
    recipient_email VARCHAR(255) NOT NULL,
    subject VARCHAR(255),
    status ENUM('pending', 'sent', 'failed', 'bounced') DEFAULT 'pending',
    error_message TEXT,
    sent_at DATETIME,
    opened_at DATETIME,
    clicked_at DATETIME,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (template_id) REFERENCES email_templates(id),
    INDEX idx_recipient (recipient_email),
    INDEX idx_status (status),
    INDEX idx_sent (sent_at)
);

-- Table: owner_change_requests (オーナーチェンジ申請)
CREATE TABLE owner_change_requests (
    id INT PRIMARY KEY AUTO_INCREMENT,
    old_franchisee_id INT NOT NULL,
    new_franchisee_id INT,
    municipality_id INT NOT NULL,
    status ENUM('pending', 'approved', 'rejected', 'completed') DEFAULT 'pending',
    request_reason TEXT,
    approval_notes TEXT,
    approved_by INT,
    approved_at DATETIME,
    completed_at DATETIME,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (old_franchisee_id) REFERENCES franchisees(id),
    FOREIGN KEY (new_franchisee_id) REFERENCES franchisees(id),
    FOREIGN KEY (municipality_id) REFERENCES municipalities(id),
    FOREIGN KEY (approved_by) REFERENCES users(id),
    INDEX idx_status (status)
);

-- Table: system_settings (システム設定)
CREATE TABLE system_settings (
    id INT PRIMARY KEY AUTO_INCREMENT,
    setting_key VARCHAR(100) UNIQUE NOT NULL,
    setting_value TEXT,
    value_type VARCHAR(20) DEFAULT 'string',
    description TEXT,
    is_public BOOLEAN DEFAULT false,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Table: audit_logs (監査ログ)
CREATE TABLE audit_logs (
    id INT PRIMARY KEY AUTO_INCREMENT,
    user_id INT,
    action VARCHAR(100) NOT NULL,
    table_name VARCHAR(100),
    record_id INT,
    old_values JSON,
    new_values JSON,
    ip_address VARCHAR(45),
    user_agent TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    INDEX idx_user (user_id),
    INDEX idx_action (action),
    INDEX idx_created (created_at)
);

-- Insert initial data
INSERT INTO system_settings (setting_key, setting_value, description) VALUES
('default_franchise_fee', '77000', 'Default franchise fee in JPY'),
('default_monthly_royalty', '4400', 'Default monthly royalty in JPY'),
('max_franchisees_per_area', '3', 'Maximum number of franchisees per municipality'),
('participant_cancellation_hours', '3', 'Hours before event for participant cancellation'),
('stripe_webhook_secret', '', 'Stripe webhook secret key'),
('smtp_host', '', 'SMTP server host'),
('smtp_port', '587', 'SMTP server port'),
('smtp_user', '', 'SMTP username'),
('smtp_from_email', 'noreply@cafe-kai.com', 'Default from email address'),
('line_official_account_url', '', 'Official LINE account URL');

-- Insert sample event categories
INSERT INTO event_categories (name, slug, description, display_order) VALUES
('ビジネス交流', 'business', 'ビジネスネットワーキングと交流', 1),
('趣味・文化', 'hobby', '共通の趣味を持つ人との交流', 2),
('学習・スキルアップ', 'learning', '新しいスキルの習得と勉強会', 3),
('健康・ウェルネス', 'wellness', '健康とウェルネスに関する活動', 4),
('地域交流', 'local', '地域コミュニティとの交流', 5),
('国際交流', 'international', '国際的な文化交流', 6);