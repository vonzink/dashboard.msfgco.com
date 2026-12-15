-- Migration 051: Add notes table for investors
-- Date: 2026-04-10
-- Note: DROP first because an older incompatible investor_notes table may exist
-- Drop only that old shape (no content column); the current table is kept.

SET @old_shape = (
    SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES t
    WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = 'investor_notes'
    AND NOT EXISTS (
        SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS c
        WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'investor_notes'
        AND c.COLUMN_NAME = 'content'
    )
);
SET @sql = IF(@old_shape > 0, 'DROP TABLE investor_notes', 'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS investor_notes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    investor_id INT NOT NULL,
    author_id INT NULL,
    author_name VARCHAR(200) NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (investor_id) REFERENCES investors(id) ON DELETE CASCADE,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL,
    INDEX idx_investor_id (investor_id),
    INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
