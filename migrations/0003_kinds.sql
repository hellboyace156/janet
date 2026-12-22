-- kind: event (holds a time slot, goes to the calendar), remind, todo (no time), wait (someone else owes it)
ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'remind';
ALTER TABLE tasks ADD COLUMN waiting_on TEXT;
ALTER TABLE tasks ADD COLUMN notes TEXT;
ALTER TABLE tasks ADD COLUMN goal TEXT;
ALTER TABLE tasks ADD COLUMN moves INTEGER NOT NULL DEFAULT 0;
UPDATE tasks SET kind = 'todo' WHERE due IS NULL;
