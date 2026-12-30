-- =============================================================================
-- School ERP — Complete PostgreSQL Schema (Auto-generated from school_erp.sqlite)
-- Tables: 145 | Indexes: 10 | Total local rows: 491
-- Safe to re-run (uses CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS)
-- =============================================================================

CREATE TABLE IF NOT EXISTS "abacus_attempts" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "level_id" INTEGER NOT NULL,
  "questions_attempted" INTEGER NOT NULL,
  "correct_answers" INTEGER NOT NULL,
  "incorrect_answers" INTEGER NOT NULL,
  "duration_seconds" INTEGER NOT NULL,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "abacus_levels" (
  "id" BIGSERIAL PRIMARY KEY,
  "level_no" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "mode" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "academic_years" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT UNIQUE NOT NULL,
  "start_date" TEXT NOT NULL,
  "end_date" TEXT NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS "account_invitations" (
  "id" BIGSERIAL PRIMARY KEY,
  "user_id" INTEGER NOT NULL,
  "token_hash" TEXT NOT NULL,
  "expires_at" TEXT NOT NULL,
  "used_at" TEXT,
  "created_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "admissions" (
  "id" BIGSERIAL PRIMARY KEY,
  "applicant_name" TEXT NOT NULL,
  "guardian_name" TEXT NOT NULL,
  "guardian_email" TEXT NOT NULL,
  "target_standard_id" INTEGER NOT NULL,
  "medium_id" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Submitted',
  "notes" TEXT DEFAULT '',
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "ai_teacher_history" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "character_key" TEXT NOT NULL,
  "topic_query" TEXT NOT NULL,
  "sources_used" INTEGER NOT NULL DEFAULT 0,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "attendance" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "division_id" INTEGER NOT NULL,
  "date" TEXT NOT NULL,
  "status_id" INTEGER NOT NULL,
  "marked_by" INTEGER NOT NULL,
  "remarks" TEXT DEFAULT '',
  "is_submitted" INTEGER NOT NULL DEFAULT 0,
  "submitted_at" TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS "attendance_corrections" (
  "id" BIGSERIAL PRIMARY KEY,
  "attendance_id" INTEGER NOT NULL,
  "requested_status_id" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "requested_by" INTEGER NOT NULL,
  "reviewed_by" INTEGER,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "attendance_settings" (
  "key" TEXT,
  "value" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "attendance_status_map" (
  "id" BIGSERIAL PRIMARY KEY,
  "ui_label" TEXT NOT NULL,
  "db_status" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "attendance_statuses" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" BIGSERIAL PRIMARY KEY,
  "user_id" INTEGER,
  "action" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" INTEGER,
  "details" TEXT DEFAULT '',
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "brain_gym_scores" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "activity_key" TEXT NOT NULL,
  "stage_group" TEXT NOT NULL,
  "score" INTEGER NOT NULL,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "certificates" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "cert_type" TEXT NOT NULL,
  "cert_no" TEXT NOT NULL,
  "issued_by" INTEGER NOT NULL,
  "issued_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "chapters" (
  "id" BIGSERIAL PRIMARY KEY,
  "standard_id" INTEGER NOT NULL,
  "subject_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "child_link_requests" (
  "id" BIGSERIAL PRIMARY KEY,
  "parent_user_id" INTEGER NOT NULL,
  "reg_no" TEXT NOT NULL,
  "dob" TEXT DEFAULT '',
  "relationship" TEXT NOT NULL DEFAULT 'Parent',
  "note" TEXT DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "student_id" INTEGER,
  "reviewed_by" INTEGER,
  "reviewed_at" TEXT,
  "admin_note" TEXT DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "class_teacher_assignments" (
  "id" BIGSERIAL PRIMARY KEY,
  "academic_year_id" INTEGER NOT NULL,
  "division_id" INTEGER NOT NULL,
  "teacher_user_id" INTEGER NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "assigned_by" INTEGER,
  "remarks" TEXT DEFAULT '',
  "assigned_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "ended_at" TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS "complaints" (
  "id" BIGSERIAL PRIMARY KEY,
  "submitted_by" INTEGER NOT NULL,
  "student_id" INTEGER,
  "category" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Open',
  "admin_response" TEXT DEFAULT '',
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "content_items" (
  "id" BIGSERIAL PRIMARY KEY,
  "content_type" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'School Curriculum',
  "original_language" TEXT NOT NULL DEFAULT 'English',
  "translation_status" TEXT NOT NULL DEFAULT 'Not Started',
  "status" TEXT NOT NULL DEFAULT 'Draft',
  "created_by" INTEGER NOT NULL,
  "reviewed_by" INTEGER,
  "approved_at" TEXT,
  "published_at" TEXT,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "content_reports" (
  "id" BIGSERIAL PRIMARY KEY,
  "lesson_id" INTEGER NOT NULL,
  "reported_by" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Open',
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "content_revisions" (
  "id" BIGSERIAL PRIMARY KEY,
  "content_item_id" INTEGER NOT NULL,
  "version_no" INTEGER NOT NULL,
  "status_change" TEXT NOT NULL,
  "note" TEXT DEFAULT '',
  "changed_by" INTEGER NOT NULL,
  "changed_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "daily_lesson_completions" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "lesson_id" INTEGER NOT NULL,
  "score" INTEGER NOT NULL,
  "max_score" INTEGER NOT NULL,
  "completed_date" TEXT DEFAULT (CURRENT_DATE::TEXT)
);

CREATE TABLE IF NOT EXISTS "daily_lesson_questions" (
  "id" BIGSERIAL PRIMARY KEY,
  "lesson_id" INTEGER NOT NULL,
  "prompt" TEXT NOT NULL,
  "visual_hint" TEXT DEFAULT '',
  "hint_text" TEXT NOT NULL,
  "option_a" TEXT NOT NULL,
  "option_b" TEXT NOT NULL,
  "option_c" TEXT NOT NULL,
  "correct_choice" TEXT NOT NULL,
  "explanation" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "daily_lessons" (
  "id" BIGSERIAL PRIMARY KEY,
  "school_id" INTEGER NOT NULL,
  "standard_number" INTEGER NOT NULL,
  "day_number" INTEGER NOT NULL,
  "subject" TEXT NOT NULL,
  "chapter_title" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "duration_minutes" INTEGER NOT NULL DEFAULT 5,
  "story_en" TEXT NOT NULL,
  "story_mr" TEXT NOT NULL,
  "story_hi" TEXT NOT NULL,
  "vedic_tip" TEXT DEFAULT '',
  "writing_prompt" TEXT DEFAULT '',
  "is_approved" INTEGER NOT NULL DEFAULT 1,
  "published_at" TEXT DEFAULT (CURRENT_DATE::TEXT)
);

CREATE TABLE IF NOT EXISTS "daily_news" (
  "id" BIGSERIAL PRIMARY KEY,
  "category_id" INTEGER NOT NULL,
  "language_id" INTEGER NOT NULL,
  "difficulty_band" TEXT NOT NULL,
  "headline" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "why_it_matters" TEXT NOT NULL,
  "interesting_fact" TEXT NOT NULL,
  "vocab_word" TEXT NOT NULL,
  "vocab_meaning" TEXT NOT NULL,
  "comprehension_question" TEXT NOT NULL,
  "thinking_prompt" TEXT DEFAULT '',
  "source_name" TEXT NOT NULL,
  "source_url" TEXT NOT NULL,
  "pub_date" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Pending Review',
  "created_by" INTEGER NOT NULL,
  "approved_by" INTEGER,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "daily_news_categories" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "daily_news_options" (
  "id" BIGSERIAL PRIMARY KEY,
  "news_id" INTEGER NOT NULL,
  "option_text" TEXT NOT NULL,
  "is_correct" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "daily_plan_items" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "plan_date" TEXT NOT NULL,
  "activity_name" TEXT NOT NULL,
  "suggested_minutes" INTEGER NOT NULL,
  "completed" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "departments" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "designations" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "divisions" (
  "id" BIGSERIAL PRIMARY KEY,
  "standard_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "education_stages" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "min_std" INTEGER NOT NULL,
  "max_std" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "event_audience_divisions" (
  "event_id" INTEGER NOT NULL,
  "division_id" INTEGER NOT NULL,
  PRIMARY KEY ("event_id", "division_id")
);

CREATE TABLE IF NOT EXISTS "event_audience_standards" (
  "event_id" INTEGER NOT NULL,
  "standard_id" INTEGER NOT NULL,
  PRIMARY KEY ("event_id", "standard_id")
);

CREATE TABLE IF NOT EXISTS "event_audience_users" (
  "event_id" INTEGER NOT NULL,
  "user_id" INTEGER NOT NULL,
  PRIMARY KEY ("event_id", "user_id")
);

CREATE TABLE IF NOT EXISTS "event_categories" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "db_event_type" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "exam_marks" (
  "id" BIGSERIAL PRIMARY KEY,
  "exam_id" INTEGER NOT NULL,
  "student_id" INTEGER NOT NULL,
  "subject_id" INTEGER NOT NULL,
  "marks_obtained" DOUBLE PRECISION NOT NULL,
  "max_marks" DOUBLE PRECISION NOT NULL,
  "min_pass_marks" DOUBLE PRECISION NOT NULL,
  "recorded_by" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "exam_schedules" (
  "id" BIGSERIAL PRIMARY KEY,
  "exam_id" INTEGER NOT NULL,
  "division_id" INTEGER NOT NULL,
  "subject_id" INTEGER NOT NULL,
  "exam_date" TEXT NOT NULL,
  "start_time" TEXT NOT NULL,
  "end_time" TEXT NOT NULL,
  "room_id" INTEGER,
  "invigilator_user_id" INTEGER,
  "max_marks" DOUBLE PRECISION NOT NULL DEFAULT 50,
  "min_pass_marks" DOUBLE PRECISION NOT NULL DEFAULT 18,
  "notes" TEXT DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "exam_types" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "exams" (
  "id" BIGSERIAL PRIMARY KEY,
  "academic_year_id" INTEGER NOT NULL,
  "exam_type_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "start_date" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "fee_categories" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "fee_invoices" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "academic_year_id" INTEGER NOT NULL,
  "fee_category_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL,
  "concession" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "due_date" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "receipt_no" TEXT,
  "paid_at" TEXT
);

CREATE TABLE IF NOT EXISTS "gk_categories" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "grade_scales" (
  "id" BIGSERIAL PRIMARY KEY,
  "min_pct" DOUBLE PRECISION NOT NULL,
  "max_pct" DOUBLE PRECISION NOT NULL,
  "grade_label" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "homework" (
  "id" BIGSERIAL PRIMARY KEY,
  "division_id" INTEGER NOT NULL,
  "subject_id" INTEGER NOT NULL,
  "teacher_user_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "instructions" TEXT NOT NULL,
  "due_date" TEXT NOT NULL,
  "file_id" INTEGER,
  "created_at" TEXT DEFAULT (NOW()::TEXT),
  "academic_year_id" INTEGER,
  "chapter_id" INTEGER,
  "topic_id" INTEGER,
  "homework_type" TEXT DEFAULT 'Written work',
  "assigned_date" TEXT DEFAULT '',
  "max_marks" DOUBLE PRECISION DEFAULT 0,
  "difficulty" TEXT DEFAULT 'Medium',
  "allow_file_submission" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'Published'
);

CREATE TABLE IF NOT EXISTS "homework_assignments" (
  "id" BIGSERIAL PRIMARY KEY,
  "homework_id" INTEGER NOT NULL,
  "division_id" INTEGER,
  "student_id" INTEGER,
  "due_date" TEXT NOT NULL,
  "publish_at" TEXT DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'Assigned',
  "notified_count" INTEGER NOT NULL DEFAULT 0,
  "assigned_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "homework_questions" (
  "id" BIGSERIAL PRIMARY KEY,
  "homework_id" INTEGER NOT NULL,
  "question_text" TEXT NOT NULL,
  "marks" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "sort_order" INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS "homework_submissions" (
  "id" BIGSERIAL PRIMARY KEY,
  "homework_id" INTEGER NOT NULL,
  "student_id" INTEGER NOT NULL,
  "submission_text" TEXT DEFAULT '',
  "file_id" INTEGER,
  "teacher_feedback" TEXT DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'Submitted',
  "submitted_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "inventory_items" (
  "id" BIGSERIAL PRIMARY KEY,
  "category" TEXT NOT NULL,
  "item_name" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 0,
  "unit" TEXT NOT NULL DEFAULT 'pcs'
);

CREATE TABLE IF NOT EXISTS "languages" (
  "id" BIGSERIAL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "learning_item_options" (
  "id" BIGSERIAL PRIMARY KEY,
  "learning_item_id" INTEGER NOT NULL,
  "option_text" TEXT NOT NULL,
  "is_correct" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "learning_items" (
  "id" BIGSERIAL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "item_type" TEXT NOT NULL,
  "standard_id" INTEGER NOT NULL,
  "language_id" INTEGER NOT NULL,
  "body" TEXT,
  "source" TEXT,
  "news_date" TEXT,
  "is_approved" INTEGER NOT NULL DEFAULT 0,
  "is_published" INTEGER NOT NULL DEFAULT 0,
  "created_by" INTEGER NOT NULL,
  "approved_by" INTEGER,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "learning_progress" (
  "student_id" BIGSERIAL PRIMARY KEY,
  "maths_stars" INTEGER NOT NULL DEFAULT 0,
  "gk_correct" INTEGER NOT NULL DEFAULT 0,
  "writing_draft" TEXT NOT NULL DEFAULT '',
  "updated_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "library_books" (
  "id" BIGSERIAL PRIMARY KEY,
  "isbn" TEXT,
  "title" TEXT NOT NULL,
  "author" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'General',
  "total_copies" INTEGER NOT NULL DEFAULT 1,
  "available_copies" INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS "library_issues" (
  "id" BIGSERIAL PRIMARY KEY,
  "book_id" INTEGER NOT NULL,
  "student_id" INTEGER NOT NULL,
  "issued_at" TEXT DEFAULT (CURRENT_DATE::TEXT),
  "due_date" TEXT NOT NULL,
  "returned_at" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Issued'
);

CREATE TABLE IF NOT EXISTS "login_2fa_challenges" (
  "id" BIGSERIAL PRIMARY KEY,
  "user_id" INTEGER NOT NULL,
  "challenge_token_hash" TEXT NOT NULL,
  "otp_hash" TEXT NOT NULL,
  "expires_at" TEXT NOT NULL,
  "used_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "low_attendance_warnings" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "parent_user_id" INTEGER,
  "attendance_pct" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "threshold_pct" DOUBLE PRECISION NOT NULL DEFAULT 75,
  "message" TEXT NOT NULL,
  "sent_by" INTEGER,
  "sent_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "acknowledged" INTEGER NOT NULL DEFAULT 0,
  "acknowledged_at" TEXT DEFAULT '',
  "notification_id" INTEGER
);

CREATE TABLE IF NOT EXISTS "mediums" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "messages" (
  "id" BIGSERIAL PRIMARY KEY,
  "sender_id" INTEGER NOT NULL,
  "recipient_id" INTEGER NOT NULL,
  "student_id" INTEGER,
  "body" TEXT NOT NULL,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "notices" (
  "id" BIGSERIAL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "scope" TEXT NOT NULL DEFAULT 'School',
  "division_id" INTEGER,
  "created_by" INTEGER NOT NULL,
  "is_published" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "notification_channels" (
  "id" BIGSERIAL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "label" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "parent_security" (
  "user_id" BIGSERIAL PRIMARY KEY,
  "pin_hash" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "parent_students" (
  "parent_user_id" INTEGER NOT NULL,
  "student_id" INTEGER NOT NULL,
  "relationship" TEXT NOT NULL DEFAULT 'Guardian',
  PRIMARY KEY ("parent_user_id", "student_id")
);

CREATE TABLE IF NOT EXISTS "parental_consents" (
  "id" BIGSERIAL PRIMARY KEY,
  "parent_user_id" INTEGER NOT NULL,
  "student_id" INTEGER NOT NULL,
  "consent_ai_learning" INTEGER NOT NULL DEFAULT 1,
  "consent_voice_transient" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "password_reset_requests" (
  "id" BIGSERIAL PRIMARY KEY,
  "user_id" INTEGER,
  "identifier" TEXT NOT NULL,
  "note" TEXT DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "token_hash" TEXT,
  "expires_at" TEXT,
  "used_at" TEXT,
  "issued_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "platform_notifications" (
  "id" BIGSERIAL PRIMARY KEY,
  "event_id" INTEGER,
  "recipient_user_id" INTEGER NOT NULL,
  "notif_type" TEXT NOT NULL DEFAULT 'published',
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "channel_in_app" TEXT NOT NULL DEFAULT 'delivered',
  "channel_email" TEXT NOT NULL DEFAULT 'not_configured',
  "channel_sms" TEXT NOT NULL DEFAULT 'not_configured',
  "channel_push" TEXT NOT NULL DEFAULT 'not_configured',
  "is_read" INTEGER NOT NULL DEFAULT 0,
  "read_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "quiz_attempts" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "cadence" TEXT NOT NULL,
  "activity_name" TEXT NOT NULL,
  "score" INTEGER NOT NULL,
  "max_score" INTEGER NOT NULL,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "revision_queue" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "lesson_id" INTEGER NOT NULL,
  "question_id" INTEGER NOT NULL,
  "stage_days" INTEGER NOT NULL DEFAULT 1,
  "next_due_date" TEXT NOT NULL,
  "distinct_correct_days" INTEGER NOT NULL DEFAULT 0,
  "last_correct_date" TEXT,
  "status" TEXT NOT NULL DEFAULT 'due'
);

CREATE TABLE IF NOT EXISTS "roles" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT UNIQUE NOT NULL
);

CREATE TABLE IF NOT EXISTS "rooms" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "capacity" INTEGER NOT NULL DEFAULT 40
);

CREATE TABLE IF NOT EXISTS "root_teacher_profile" (
  "user_id" BIGSERIAL PRIMARY KEY,
  "teacher_role_enabled" INTEGER NOT NULL DEFAULT 0,
  "availability_status" TEXT NOT NULL DEFAULT 'Available',
  "specialization" TEXT NOT NULL DEFAULT '',
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "school_compliance" (
  "key" TEXT,
  "value" TEXT NOT NULL,
  PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "school_events" (
  "id" BIGSERIAL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "event_type" TEXT NOT NULL,
  "event_date" TEXT NOT NULL,
  "description" TEXT DEFAULT '',
  "end_date" TEXT DEFAULT '',
  "start_time" TEXT DEFAULT '',
  "end_time" TEXT DEFAULT '',
  "is_all_day" INTEGER NOT NULL DEFAULT 1,
  "location" TEXT DEFAULT '',
  "attachment_file_id" INTEGER,
  "organizer" TEXT DEFAULT '',
  "recurrence" TEXT DEFAULT 'none',
  "reminder_minutes" INTEGER NOT NULL DEFAULT 60,
  "audience_type" TEXT NOT NULL DEFAULT 'entire_school',
  "status" TEXT NOT NULL DEFAULT 'Published',
  "publish_across_platform" INTEGER NOT NULL DEFAULT 1,
  "source_type" TEXT DEFAULT 'calendar',
  "source_ref_id" INTEGER,
  "created_by" INTEGER,
  "published_at" TEXT,
  "updated_at" TEXT DEFAULT '',
  "event_category" TEXT DEFAULT 'Event',
  "event_category_id" INTEGER
);

CREATE TABLE IF NOT EXISTS "school_expenses" (
  "id" BIGSERIAL PRIMARY KEY,
  "category" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "amount" DOUBLE PRECISION NOT NULL,
  "expense_date" TEXT NOT NULL,
  "recorded_by" INTEGER NOT NULL,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "school_settings" (
  "key" TEXT,
  "value" TEXT NOT NULL,
  PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "schools" (
  "id" BIGSERIAL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "board" TEXT NOT NULL DEFAULT 'Maharashtra State Board',
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "secure_files" (
  "id" BIGSERIAL PRIMARY KEY,
  "stored_name" TEXT NOT NULL,
  "original_name" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" INTEGER,
  "uploaded_by" INTEGER NOT NULL,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "semesters" (
  "id" BIGSERIAL PRIMARY KEY,
  "academic_year_id" INTEGER,
  "name" TEXT NOT NULL,
  "start_date" TEXT NOT NULL DEFAULT '',
  "end_date" TEXT NOT NULL DEFAULT '',
  "is_active" INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS "staff_appraisals" (
  "id" BIGSERIAL PRIMARY KEY,
  "staff_user_id" INTEGER NOT NULL,
  "period" TEXT NOT NULL,
  "rating" INTEGER NOT NULL DEFAULT 4,
  "strengths" TEXT NOT NULL DEFAULT '',
  "improvements" TEXT NOT NULL DEFAULT '',
  "reviewed_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "staff_attendance" (
  "id" BIGSERIAL PRIMARY KEY,
  "staff_user_id" INTEGER NOT NULL,
  "date" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "marked_by" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "staff_attendance_corrections" (
  "id" BIGSERIAL PRIMARY KEY,
  "staff_user_id" INTEGER NOT NULL,
  "date" TEXT NOT NULL,
  "orig_status" TEXT NOT NULL DEFAULT '',
  "orig_check_in" TEXT NOT NULL DEFAULT '',
  "orig_check_out" TEXT NOT NULL DEFAULT '',
  "orig_break_minutes" INTEGER NOT NULL DEFAULT 0,
  "new_status" TEXT NOT NULL,
  "new_check_in" TEXT NOT NULL DEFAULT '',
  "new_check_out" TEXT NOT NULL DEFAULT '',
  "new_break_minutes" INTEGER NOT NULL DEFAULT 0,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "requested_by" INTEGER,
  "reviewed_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "reviewed_at" TEXT
);

CREATE TABLE IF NOT EXISTS "staff_certificates" (
  "id" BIGSERIAL PRIMARY KEY,
  "staff_user_id" INTEGER NOT NULL,
  "cert_type" TEXT NOT NULL,
  "cert_no" TEXT NOT NULL,
  "issued_date" TEXT NOT NULL,
  "notes" TEXT NOT NULL DEFAULT '',
  "issued_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "staff_departments" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "staff_leaves" (
  "id" BIGSERIAL PRIMARY KEY,
  "staff_user_id" INTEGER NOT NULL,
  "leave_date" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Pending'
);

CREATE TABLE IF NOT EXISTS "staff_payroll_slips" (
  "id" BIGSERIAL PRIMARY KEY,
  "staff_user_id" INTEGER NOT NULL,
  "month" TEXT NOT NULL,
  "basic_salary" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "allowances" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "deductions" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "net_salary" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "paid_at" TEXT,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "staff_profiles" (
  "user_id" BIGSERIAL PRIMARY KEY,
  "designation" TEXT NOT NULL,
  "qualification" TEXT NOT NULL,
  "joining_date" TEXT NOT NULL,
  "monthly_salary" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "staff_category" TEXT NOT NULL DEFAULT 'Teaching',
  "department" TEXT DEFAULT 'Academics',
  "employee_id" TEXT DEFAULT '',
  "department_id" INTEGER,
  "designation_id" INTEGER
);

CREATE TABLE IF NOT EXISTS "staff_responsibilities" (
  "id" BIGSERIAL PRIMARY KEY,
  "staff_user_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "scope" TEXT NOT NULL DEFAULT '',
  "assigned_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "staff_settings" (
  "key" TEXT,
  "value" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "standards" (
  "id" BIGSERIAL PRIMARY KEY,
  "std_number" INTEGER NOT NULL,
  "label" TEXT NOT NULL,
  "stage_id" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "streams" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "student_achievements" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "reward_type" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "earned_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "student_documents" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "file_id" INTEGER,
  "doc_type" TEXT NOT NULL,
  "doc_name" TEXT NOT NULL DEFAULT '',
  "verified" INTEGER NOT NULL DEFAULT 0,
  "verified_by" INTEGER,
  "verified_at" TEXT DEFAULT '',
  "notes" TEXT DEFAULT '',
  "uploaded_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "student_enrollments" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "academic_year_id" INTEGER NOT NULL,
  "division_id" INTEGER NOT NULL,
  "roll_no" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'Active'
);

CREATE TABLE IF NOT EXISTS "student_leaves" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "leave_date" TEXT NOT NULL,
  "end_date" TEXT NOT NULL DEFAULT '',
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "requested_by" INTEGER,
  "reviewed_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "attachment_file_id" INTEGER,
  "attachment_name" TEXT DEFAULT '',
  "review_note" TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS "student_pins" (
  "student_id" BIGSERIAL PRIMARY KEY,
  "pin_hash" TEXT NOT NULL,
  "updated_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "student_promotions_log" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "action_type" TEXT NOT NULL,
  "from_academic_year_id" INTEGER,
  "to_academic_year_id" INTEGER,
  "from_division_id" INTEGER,
  "to_division_id" INTEGER,
  "from_roll_no" INTEGER,
  "to_roll_no" INTEGER,
  "remarks" TEXT DEFAULT '',
  "performed_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "student_transport" (
  "student_id" BIGSERIAL PRIMARY KEY,
  "route_id" INTEGER NOT NULL,
  "pickup_stop" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "students" (
  "id" BIGSERIAL PRIMARY KEY,
  "reg_no" TEXT NOT NULL,
  "full_name" TEXT NOT NULL,
  "dob" TEXT NOT NULL,
  "gender" TEXT,
  "address" TEXT DEFAULT '',
  "emergency_contact" TEXT DEFAULT '',
  "previous_school" TEXT DEFAULT '',
  "admission_date" TEXT NOT NULL,
  "preferred_language_id" INTEGER NOT NULL,
  "medium_id" INTEGER NOT NULL,
  "stream_id" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Active',
  "photo_file_id" INTEGER,
  "blood_group" TEXT DEFAULT '',
  "nationality" TEXT DEFAULT 'Indian',
  "religion" TEXT DEFAULT '',
  "caste_category" TEXT DEFAULT '',
  "apaar_id" TEXT DEFAULT '',
  "udise_pen" TEXT DEFAULT '',
  "aadhaar_last4" TEXT DEFAULT '',
  "medical_notes" TEXT DEFAULT '',
  "guardian_relation" TEXT DEFAULT 'Parent',
  "sibling_group_key" TEXT DEFAULT '',
  "admission_no" TEXT DEFAULT '',
  "created_at" TEXT DEFAULT '',
  "school_id" INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS "sub_admin_module_permissions" (
  "user_id" INTEGER NOT NULL,
  "module_key" TEXT NOT NULL,
  "can_view" INTEGER NOT NULL DEFAULT 0,
  "can_add" INTEGER NOT NULL DEFAULT 0,
  "can_edit" INTEGER NOT NULL DEFAULT 0,
  "can_delete" INTEGER NOT NULL DEFAULT 0,
  "can_approve" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY ("user_id", "module_key")
);

CREATE TABLE IF NOT EXISTS "sub_admin_permissions" (
  "user_id" INTEGER NOT NULL,
  "permission_key" TEXT NOT NULL,
  "granted_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  PRIMARY KEY ("user_id", "permission_key")
);

CREATE TABLE IF NOT EXISTS "sub_admin_role_template_permissions" (
  "template_id" INTEGER NOT NULL,
  "permission_key" TEXT NOT NULL,
  PRIMARY KEY ("template_id", "permission_key")
);

CREATE TABLE IF NOT EXISTS "sub_admin_role_template_sections" (
  "template_id" INTEGER NOT NULL,
  "section_id" TEXT NOT NULL,
  PRIMARY KEY ("template_id", "section_id")
);

CREATE TABLE IF NOT EXISTS "sub_admin_role_templates" (
  "id" BIGSERIAL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "department" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "created_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "sub_admin_scope_academic_years" (
  "user_id" INTEGER NOT NULL,
  "academic_year_id" INTEGER NOT NULL,
  PRIMARY KEY ("user_id", "academic_year_id")
);

CREATE TABLE IF NOT EXISTS "sub_admin_scope_departments" (
  "user_id" INTEGER NOT NULL,
  "department_name" TEXT NOT NULL,
  PRIMARY KEY ("user_id", "department_name")
);

CREATE TABLE IF NOT EXISTS "sub_admin_scope_divisions" (
  "user_id" INTEGER NOT NULL,
  "division_id" INTEGER NOT NULL,
  PRIMARY KEY ("user_id", "division_id")
);

CREATE TABLE IF NOT EXISTS "sub_admin_scope_standards" (
  "user_id" INTEGER NOT NULL,
  "standard_id" INTEGER NOT NULL,
  PRIMARY KEY ("user_id", "standard_id")
);

CREATE TABLE IF NOT EXISTS "sub_admin_scope_subjects" (
  "user_id" INTEGER NOT NULL,
  "subject_id" INTEGER NOT NULL,
  PRIMARY KEY ("user_id", "subject_id")
);

CREATE TABLE IF NOT EXISTS "sub_admin_scopes" (
  "user_id" BIGSERIAL PRIMARY KEY,
  "all_standards" INTEGER NOT NULL DEFAULT 1,
  "all_divisions" INTEGER NOT NULL DEFAULT 1,
  "all_subjects" INTEGER NOT NULL DEFAULT 1,
  "can_export_reports" INTEGER NOT NULL DEFAULT 0,
  "can_approve_publish_content" INTEGER NOT NULL DEFAULT 0,
  "can_access_financials" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "all_academic_years" INTEGER NOT NULL DEFAULT 1,
  "all_departments" INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS "sub_admin_sections" (
  "user_id" INTEGER NOT NULL,
  "section_id" TEXT NOT NULL,
  "granted_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  PRIMARY KEY ("user_id", "section_id")
);

CREATE TABLE IF NOT EXISTS "subjects" (
  "id" BIGSERIAL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "syllabus_progress" (
  "id" BIGSERIAL PRIMARY KEY,
  "chapter_id" INTEGER NOT NULL,
  "academic_year_id" INTEGER NOT NULL,
  "is_completed" INTEGER NOT NULL DEFAULT 0,
  "completed_at" TEXT,
  "updated_by" INTEGER
);

CREATE TABLE IF NOT EXISTS "system_settings" (
  "key" TEXT,
  "value" TEXT NOT NULL,
  "updated_by" INTEGER,
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "teacher_assignment_history" (
  "id" BIGSERIAL PRIMARY KEY,
  "assignment_type" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "academic_year_id" INTEGER,
  "division_id" INTEGER,
  "subject_id" INTEGER,
  "teacher_user_id" INTEGER,
  "previous_teacher_id" INTEGER,
  "remarks" TEXT DEFAULT '',
  "performed_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "teacher_assignments" (
  "id" BIGSERIAL PRIMARY KEY,
  "teacher_user_id" INTEGER NOT NULL,
  "academic_year_id" INTEGER NOT NULL,
  "division_id" INTEGER NOT NULL,
  "subject_id" INTEGER NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "assigned_by" INTEGER,
  "created_at" TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS "teacher_notifications" (
  "id" BIGSERIAL PRIMARY KEY,
  "teacher_user_id" INTEGER NOT NULL,
  "timetable_id" INTEGER,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "is_read" INTEGER NOT NULL DEFAULT 0,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "teacher_quiz_assignments" (
  "id" BIGSERIAL PRIMARY KEY,
  "quiz_id" INTEGER NOT NULL,
  "assignment_mode" TEXT NOT NULL,
  "division_id" INTEGER,
  "student_id" INTEGER,
  "assigned_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "teacher_quiz_questions" (
  "id" BIGSERIAL PRIMARY KEY,
  "quiz_id" INTEGER NOT NULL,
  "question_type" TEXT NOT NULL DEFAULT 'MCQ',
  "question_text" TEXT NOT NULL,
  "options_json" TEXT DEFAULT '[]',
  "correct_answer" TEXT DEFAULT '',
  "marks" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "image_file_id" INTEGER,
  "sort_order" INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS "teacher_quiz_submissions" (
  "id" BIGSERIAL PRIMARY KEY,
  "quiz_id" INTEGER NOT NULL,
  "student_id" INTEGER NOT NULL,
  "answers_json" TEXT NOT NULL DEFAULT '{}',
  "started_at" TEXT DEFAULT '',
  "submitted_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "time_taken_seconds" INTEGER NOT NULL DEFAULT 0,
  "auto_marks" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "manual_marks" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "total_marks" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "percentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "correct_count" INTEGER NOT NULL DEFAULT 0,
  "incorrect_count" INTEGER NOT NULL DEFAULT 0,
  "unanswered_count" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'Submitted',
  "teacher_comment" TEXT DEFAULT '',
  "result_published" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "teacher_quizzes" (
  "id" BIGSERIAL PRIMARY KEY,
  "teacher_user_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT DEFAULT '',
  "division_id" INTEGER,
  "subject_id" INTEGER,
  "chapter_id" INTEGER,
  "topic_id" INTEGER,
  "file_id" INTEGER,
  "total_marks" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "timer_enabled" INTEGER NOT NULL DEFAULT 0,
  "duration_minutes" INTEGER NOT NULL DEFAULT 0,
  "allow_retakes" INTEGER NOT NULL DEFAULT 0,
  "start_at" TEXT DEFAULT '',
  "due_at" TEXT DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'Draft',
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "teacher_remarks" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "teacher_user_id" INTEGER NOT NULL,
  "remark_date" TEXT NOT NULL,
  "remark" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "teacher_study_materials" (
  "id" BIGSERIAL PRIMARY KEY,
  "teacher_user_id" INTEGER NOT NULL,
  "division_id" INTEGER,
  "subject_id" INTEGER,
  "material_type" TEXT NOT NULL DEFAULT 'Notes',
  "title" TEXT NOT NULL,
  "description" TEXT DEFAULT '',
  "file_id" INTEGER,
  "external_url" TEXT DEFAULT '',
  "shared_with_class" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "teacher_telegram_settings" (
  "teacher_user_id" BIGSERIAL PRIMARY KEY,
  "telegram_chat_id" TEXT DEFAULT '',
  "reminder_minutes_before" INTEGER NOT NULL DEFAULT 10,
  "enabled" INTEGER NOT NULL DEFAULT 1,
  "updated_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "telegram_reminder_logs" (
  "id" BIGSERIAL PRIMARY KEY,
  "teacher_user_id" INTEGER NOT NULL,
  "timetable_id" INTEGER,
  "sent_date" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "timetable_periods" (
  "id" BIGSERIAL PRIMARY KEY,
  "period_no" INTEGER NOT NULL,
  "label" TEXT NOT NULL,
  "start_time" TEXT NOT NULL,
  "end_time" TEXT NOT NULL,
  "is_break" INTEGER NOT NULL DEFAULT 0,
  "slot_type" TEXT NOT NULL DEFAULT 'Class Period',
  "schedule_profile" TEXT NOT NULL DEFAULT 'Regular'
);

CREATE TABLE IF NOT EXISTS "timetable_settings" (
  "key" TEXT,
  "value" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "timetable_substitutions" (
  "id" BIGSERIAL PRIMARY KEY,
  "timetable_id" INTEGER NOT NULL,
  "sub_date" TEXT NOT NULL,
  "original_teacher_id" INTEGER,
  "substitute_teacher_id" INTEGER NOT NULL,
  "reason" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'Assigned',
  "created_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "timetables" (
  "id" BIGSERIAL PRIMARY KEY,
  "division_id" INTEGER NOT NULL,
  "subject_id" INTEGER NOT NULL,
  "teacher_user_id" INTEGER NOT NULL,
  "room_id" INTEGER NOT NULL,
  "day_of_week" TEXT NOT NULL,
  "start_time" TEXT NOT NULL,
  "end_time" TEXT NOT NULL,
  "academic_year_id" INTEGER,
  "semester_id" INTEGER
);

CREATE TABLE IF NOT EXISTS "topics" (
  "id" BIGSERIAL PRIMARY KEY,
  "chapter_id" INTEGER NOT NULL,
  "title" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "topper_records" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "academic_year_id" INTEGER,
  "exam_id" INTEGER,
  "subject_id" INTEGER,
  "division_id" INTEGER,
  "category" TEXT NOT NULL,
  "rank_no" INTEGER NOT NULL DEFAULT 1,
  "total_marks" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "max_marks" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "percentage" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "description" TEXT DEFAULT '',
  "photo_url" TEXT DEFAULT '',
  "parent_consent" INTEGER NOT NULL DEFAULT 0,
  "review_status" TEXT NOT NULL DEFAULT 'Pending',
  "is_published_public" INTEGER NOT NULL DEFAULT 0,
  "approved_by" INTEGER,
  "approved_at" TEXT DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "show_in_public_banner" INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS "topper_settings" (
  "key" TEXT,
  "value" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "transport_routes" (
  "id" BIGSERIAL PRIMARY KEY,
  "route_name" TEXT NOT NULL,
  "stops" TEXT NOT NULL,
  "vehicle_id" INTEGER,
  "monthly_fee" DOUBLE PRECISION NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "transport_vehicles" (
  "id" BIGSERIAL PRIMARY KEY,
  "vehicle_no" TEXT NOT NULL,
  "driver_name" TEXT NOT NULL,
  "driver_phone" TEXT NOT NULL,
  "capacity" INTEGER NOT NULL DEFAULT 30
);

CREATE TABLE IF NOT EXISTS "user_mfa" (
  "user_id" BIGSERIAL PRIMARY KEY,
  "totp_secret" TEXT,
  "is_enabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "recovery_codes_json" TEXT NOT NULL DEFAULT '[]',
  "enabled_at" TEXT,
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "user_notification_prefs" (
  "user_id" BIGSERIAL PRIMARY KEY,
  "allow_event_alerts" INTEGER NOT NULL DEFAULT 1,
  "allow_reminders" INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS "user_sessions" (
  "id" BIGSERIAL PRIMARY KEY,
  "user_id" INTEGER NOT NULL,
  "jti" TEXT NOT NULL,
  "device_label" TEXT NOT NULL DEFAULT 'Web Browser',
  "user_agent" TEXT NOT NULL DEFAULT '',
  "ip_address" TEXT NOT NULL DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "last_seen_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "revoked_at" TEXT,
  "session_mode" TEXT NOT NULL DEFAULT 'parent',
  "locked_child_id" INTEGER
);

CREATE TABLE IF NOT EXISTS "users" (
  "id" BIGSERIAL PRIMARY KEY,
  "email" TEXT UNIQUE NOT NULL,
  "full_name" TEXT NOT NULL,
  "role_id" INTEGER NOT NULL,
  "password_hash" TEXT NOT NULL,
  "phone" TEXT,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TEXT DEFAULT (NOW()::TEXT),
  "is_root_admin" BOOLEAN NOT NULL DEFAULT FALSE,
  "token_version" INTEGER NOT NULL DEFAULT 1,
  "username" TEXT UNIQUE,
  "department" TEXT DEFAULT '',
  "designation" TEXT DEFAULT '',
  "employee_id" TEXT DEFAULT '',
  "profile_photo_url" TEXT DEFAULT '',
  "account_status" TEXT NOT NULL DEFAULT 'Active',
  "suspension_reason" TEXT DEFAULT '',
  "suspended_at" TEXT,
  "archived_at" TEXT,
  "role_template_id" INTEGER,
  "two_factor_enabled" BOOLEAN NOT NULL DEFAULT FALSE,
  "school_id" INTEGER NOT NULL DEFAULT 1,
  "department_id" INTEGER,
  "designation_id" INTEGER
);

CREATE TABLE IF NOT EXISTS "vedic_progress" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "method_key" TEXT NOT NULL,
  "attempted" INTEGER NOT NULL DEFAULT 0,
  "correct" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TEXT DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "website_announcements" (
  "id" BIGSERIAL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "body" TEXT DEFAULT '',
  "category" TEXT DEFAULT 'Announcement',
  "is_public" INTEGER NOT NULL DEFAULT 1,
  "created_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "website_banners" (
  "id" BIGSERIAL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "subtitle" TEXT DEFAULT '',
  "cta_text" TEXT DEFAULT 'Apply for Admission',
  "image_url" TEXT DEFAULT '',
  "is_active" INTEGER NOT NULL DEFAULT 1,
  "sort_order" INTEGER NOT NULL DEFAULT 1,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "media_type" TEXT NOT NULL DEFAULT 'image',
  "media_file_id" INTEGER,
  "eyebrow" TEXT NOT NULL DEFAULT '',
  "cta_url" TEXT NOT NULL DEFAULT '#admissions',
  "secondary_cta_text" TEXT NOT NULL DEFAULT 'Explore Campus',
  "secondary_cta_url" TEXT NOT NULL DEFAULT '#campus',
  "duration_sec" INTEGER NOT NULL DEFAULT 6,
  "updated_at" TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS "website_enquiries" (
  "id" BIGSERIAL PRIMARY KEY,
  "ref_no" TEXT NOT NULL,
  "student_name" TEXT NOT NULL,
  "parent_name" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "email" TEXT DEFAULT '',
  "standard_label" TEXT DEFAULT 'Standard 1',
  "message" TEXT DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'New',
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "website_gallery" (
  "id" BIGSERIAL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "album" TEXT DEFAULT 'Campus Life',
  "image_url" TEXT DEFAULT '',
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  "media_file_id" INTEGER
);

CREATE TABLE IF NOT EXISTS "website_media" (
  "id" BIGSERIAL PRIMARY KEY,
  "sha256" TEXT NOT NULL,
  "original_name" TEXT NOT NULL,
  "media_type" TEXT NOT NULL,
  "mime_type" TEXT NOT NULL,
  "size_bytes" INTEGER NOT NULL,
  "content_blob" BYTEA NOT NULL,
  "uploaded_by" INTEGER,
  "created_at" TEXT NOT NULL DEFAULT (NOW()::TEXT)
);

CREATE TABLE IF NOT EXISTS "website_settings" (
  "key" TEXT,
  "value" TEXT NOT NULL DEFAULT '',
  "updated_at" TEXT NOT NULL DEFAULT (NOW()::TEXT),
  PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "writing_submissions" (
  "id" BIGSERIAL PRIMARY KEY,
  "student_id" INTEGER NOT NULL,
  "language_id" INTEGER NOT NULL,
  "prompt" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "word_count" INTEGER NOT NULL,
  "teacher_feedback" TEXT DEFAULT '',
  "created_at" TEXT DEFAULT (NOW()::TEXT)
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_audit_logs_user_action ON audit_logs(user_id, action);
CREATE INDEX IF NOT EXISTS idx_platform_notif_event ON platform_notifications(event_id);
CREATE INDEX IF NOT EXISTS idx_platform_notif_user_read ON platform_notifications(recipient_user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_school_events_date_status ON school_events(event_date, status);
CREATE INDEX IF NOT EXISTS idx_staff_att_date ON staff_attendance(date, staff_user_id);
CREATE INDEX IF NOT EXISTS idx_teacher_notif_user ON teacher_notifications(teacher_user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_timetables_division_day ON timetables(division_id, day_of_week);
CREATE INDEX IF NOT EXISTS idx_timetables_semester ON timetables(semester_id);
CREATE INDEX IF NOT EXISTS idx_timetables_teacher_day ON timetables(teacher_user_id, day_of_week);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked_at);
