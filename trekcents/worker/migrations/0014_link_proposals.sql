-- Identity isolation phase 1, item 3: an owner's "assign this member to a person" no longer links them; it waits in
-- access.pending_participant_id until that member accepts. pending_proposed_by names the owner who proposed it; NULL
-- means the member's own claim, waiting for an owner. Every pending row before this migration was a member's own claim.
ALTER TABLE access ADD COLUMN pending_proposed_by TEXT;
