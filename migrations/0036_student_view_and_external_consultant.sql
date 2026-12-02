-- 0036 已由 Antigravity 在 spec-0036-student-view-ext 分支登记占号。
ALTER TABLE students ADD COLUMN view_options TEXT DEFAULT NULL;
ALTER TABLE users ADD COLUMN scope_campus TEXT NOT NULL DEFAULT '';
ALTER TABLE teachers ADD COLUMN campuses TEXT NOT NULL DEFAULT '[]';
