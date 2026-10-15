-- Identity isolation phase 1, item 2: every member's "this is me" needs an owner's approval. The server no longer reads
-- groups.claim_approval (it can't be switched off); this keeps the stored value truthful for anything that still does.
UPDATE groups SET claim_approval = 1;
