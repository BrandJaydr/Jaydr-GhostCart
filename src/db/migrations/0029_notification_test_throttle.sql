-- "Send a test" in Settings is limited to one per person per minute (the route claims this
-- time in a single statement). Without it the button could send unlimited email and WhatsApp
-- messages at the operator's expense.
ALTER TABLE notification_prefs ADD COLUMN IF NOT EXISTS last_test_at TIMESTAMPTZ;
