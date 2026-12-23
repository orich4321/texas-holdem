-- Defense in depth: only this server, which connects as the table owner, reads these tables.
-- Matches the live database, where RLS is already on; tables that have it are not touched or locked.
DO $$
DECLARE target text;
BEGIN
  FOR target IN
    SELECT c.relname FROM pg_class c
    WHERE c.relnamespace = current_schema()::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity
      AND c.relname = ANY (ARRAY['Account', 'AccountHiddenGame', 'AccountSession', 'ChipAdjustment', 'CoachHand', 'CoachPublicHand', 'CoachQuota', 'CoachReport', 'Friend', 'FriendRequest', 'GameEvent', 'GameInvite', 'GamePreset', 'GameSnapshot', 'JackpotHand', 'JackpotPool', 'Player', 'PreAction', 'Room', 'Settlement'])
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', target);
  END LOOP;
END $$;
