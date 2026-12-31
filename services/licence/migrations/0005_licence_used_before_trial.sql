-- The hours a PC had used when its trial began, which the trial's own allowance is counted from.
-- NULL: the trial was started again and the PC has not checked in since.
ALTER TABLE licence ADD COLUMN used_before_trial_ms INTEGER DEFAULT 0;
