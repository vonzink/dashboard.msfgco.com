-- Fix user_preferences table schema
-- Old table had (user_id UNIQUE, theme, default_goal_period) — single row per user
-- New schema: key-value store with (user_id, preference_key) UNIQUE — multiple rows per user
-- Preserves nothing — old table had only 1 row with default values
-- Drop only the old shape (no preference_key column): an unconditional drop
-- emptied the live table at boot.

SET @old_shape = (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES t
  WHERE t.TABLE_SCHEMA = DATABASE() AND t.TABLE_NAME = 'user_preferences'
  AND NOT EXISTS (
    SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS c
    WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'user_preferences'
    AND c.COLUMN_NAME = 'preference_key'
  )
);
SET @sql = IF(@old_shape > 0, 'DROP TABLE user_preferences', 'SELECT 1');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

CREATE TABLE IF NOT EXISTS user_preferences (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  preference_key VARCHAR(100) NOT NULL,
  preference_value TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_user_pref (user_id, preference_key),
  INDEX idx_user_id (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
