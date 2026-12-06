export const CREDIT_TABLES = {
  credit_income_entries: {label: "确认收入入账", fields: ["booked_on", "amount", "unpriced_units", "source", "reversed_by"]},
  credit_debts: {label: "欠课时", fields: ["student_id", "lesson_id", "participant_id", "course_type_id", "category_id", "units", "remaining_units", "settled_at"]},
  student_payment_resolutions: {label: "缴费分类", fields: ["student_id", "kind", "stage_id", "other_category", "other_note", "recognized_date"]},
  student_balances_ledger: {label: "预收余额流水", fields: ["student_id", "type", "amount", "payment_id", "package_id", "reason"]},
  student_payment_allocations: {label: "缴费分配", fields: ["student_id", "package_id", "payment_id", "ledger_id", "amount"]},
};

export const creditTables = Object.fromEntries(
  Object.entries(CREDIT_TABLES).map(([name, spec]) => [name, {
    pk: ["tenant_id", "id"],
    columns: ["tenant_id", "id", ...spec.fields, "created_at", "created_by",
      "updated_at", "updated_by", "version", "deleted_at"],
    tenant: true,
  }]),
);
export const backupTables = {

  ...creditTables,
  tenants: {
    columns: [
      "id",
      "gallery_storage_limit",
      "slug",
      "name",
      "type",
      "city",
      "status",
      "expires_at",
      "staff_seat_limit",
      "student_seat_limit",
      "contact_enc",
      "disabled_at",
      "disabled_by",
      "disabled_reason",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: false,
  },

  tenant_branding: {
    columns: [
      "tenant_id",
      "id",
      "display_name",
      "logo",
      "login_bg",
      "theme_color",
      "welcome_text",
      "consultant_qr",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
      "contact_text",
    ],
    tenant: true,
  },
  tenant_modules: {
    columns: [
      "tenant_id",
      "id",
      "enabled",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  tenant_settings: {
    columns: [
      "tenant_id",
      "id",
      "value",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  tenant_role_rights: {
    columns: [
      "tenant_id",
      "id",
      "role",
      "module",
      "action",
      "allowed",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  users: {
    columns: [
      "tenant_id",
      "id",
      "phone_hmac",
      "phone_enc",
      "phone_last4",
      "name",
      "roles",
      "teacher_id",
      "student_id",
      "salt",
      "digest",
      "iterations",
      "must_change",
      "active",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  sessions: {
    columns: [
      "tenant_id",
      "id",
      "token_hash",
      "user_id",
      "expires_at",
      "last_seen_at",
      "idle_ms",
      "ip",
      "ua",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  security_limits: {
    columns: ["key", "count", "window_start", "locked_until"],
    tenant: false,
  },
  auth_log: {
    columns: [
      "tenant_id",
      "id",
      "at",
      "user_id",
      "phone_last4",
      "event",
      "ip",
      "ua",
    ],
    tenant: true,
  },
  audit_log: {
    columns: [
      "tenant_id",
      "id",
      "at",
      "actor_id",
      "actor_label",
      "module",
      "action",
      "entity_id",
      "summary",
      "before_json",
      "after_json",
      "money_version",
    ],
    tenant: true,
  },

  students: {
    columns: [
      "tenant_id",
      "id",
      "name",
      "gender",
      "birth_year",
      "school",
      "grade",
      "direction",
      "phone_enc",
      "parent_name",
      "parent_phone_enc",
      "status",
      "notes",
      "sort_order",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
      "billing_mode",
    ],
    tenant: true,
  },
  teachers: {
    columns: [
      "tenant_id",
      "id",
      "name",
      "phone_enc",
      "subjects",
      "employment",
      "status",
      "sort_order",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
      "show_in_timetable",
    ],
    tenant: true,
  },
  course_categories: {
    columns: [
      "tenant_id",
      "id",
      "name",
      "color",
      "active",
      "sort_order",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  course_types: {
    columns: [
      "tenant_id",
      "id",
      "name",
      "category_id",
      "format",
      "default_minutes",
      "units_per_lesson",
      "capacity",
      "active",
      "sort_order",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  locations: {
    columns: [
      "tenant_id",
      "id",
      "name",
      "campus",
      "offsite",
      "capacity",
      "active",
      "sort_order",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  student_schedule_blocks: {
    columns: [
      "tenant_id",
      "id",
      "student_id",
      "weekday",
      "start_time",
      "end_time",
      "label",
      "active",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  schedule_templates: {
    columns: [
      "tenant_id",
      "id",
      "teacher_id",
      "assistant_id",
      "course_type_id",
      "location_id",
      "weekday",
      "start_time",
      "duration",
      "units",
      "mode",
      "date_from",
      "date_to",
      "active",
      "note",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
      "class_id",
      "unit_minutes",
    ],
    tenant: true,
  },
  schedule_enrollments: {
    columns: [
      "tenant_id",
      "id",
      "template_id",
      "student_id",
      "date_from",
      "date_to",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  lessons: {
    columns: [
      "tenant_id",
      "id",
      "start_at",
      "duration",
      "units",
      "teacher_id",
      "assistant_id",
      "course_type_id",
      "location_id",
      "mode",
      "status",
      "template_id",
      "occurrence_date",
      "note",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
      "teacher_paid",
      "format",
      "override_rate",
      "override_basis",
      "locked_rate",
      "current_submission_id",
      "class_id",
      "unit_minutes",
    ],
    tenant: true,
  },
  lesson_participants: {
    columns: [
      "tenant_id",
      "id",
      "lesson_id",
      "student_id",
      "attendance",
      "deducted",
      "package_id",
      "makeup_for",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  packages: {
    columns: [
      "tenant_id",
      "id",
      "student_id",
      "course_type_id",
      "units_total",
      "valid_from",
      "valid_to",
      "status",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
      "stage_id",
      "purchase_date",
      "scope_kind",
      "category_id",
      "unit_price",
      "amount",
    ],
    tenant: true,
  },
  tenant_data_versions: {
    columns: ["tenant_id", "version"],
    tenant: true,
  },
  student_stages: {
    columns: [
      "tenant_id",
      "id",
      "student_id",
      "name",
      "date_from",
      "date_to",
      "goal",
      "status",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  package_transactions: {
    columns: [
      "tenant_id",
      "id",
      "package_id",
      "student_id",
      "delta",
      "type",
      "date",
      "participant_id",
      "reference_id",
      "note",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  student_payments: {
    columns: [
      "tenant_id",
      "id",
      "student_id",
      "package_id",
      "paid_at",
      "method",
      "note",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
      "amount",
    ],
    tenant: true,
  },
  makeup_links: {
    columns: [
      "tenant_id",
      "id",
      "original_participant_id",
      "target_participant_id",
      "target_lesson_id",
      "note",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  settlements: {
    columns: [
      "tenant_id",
      "id",
      "month",
      "locked",
      "summary",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
      "status",
      "submitted_by",
      "submitted_at",
      "submitted_revision",
      "approved_by",
      "approved_at",
      "snapshot_token",
      "reason",
      "total_amount",
      "tuition_amount",
      "cost_amount",
      "profit_amount",
      "submitted_fingerprint",
    ],
    tenant: true,
  },
  credit_operations: {
    columns: [
      "tenant_id",
      "id",
      "actor_id",
      "request_hash",
      "response_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  teacher_rates: {
    columns: [
      "tenant_id",
      "id",
      "teacher_id",
      "course_type_id",
      "format",
      "rate_basis",
      "rate",
      "effective_from",
      "effective_to",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  teacher_payments: {
    columns: [
      "tenant_id",
      "id",
      "teacher_id",
      "month",
      "amount",
      "paid_at",
      "note",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  teacher_adjustments: {
    columns: [
      "tenant_id",
      "id",
      "teacher_id",
      "month",
      "amount",
      "reason",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  other_costs: {
    columns: [
      "tenant_id",
      "id",
      "date",
      "category",
      "amount",
      "note",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  payroll_snapshots: {
    columns: [
      "tenant_id",
      "id",
      "month",
      "snapshot_token",
      "lesson_id",
      "teacher_id",
      "rate",
      "rate_basis",
      "quantity",
      "amount",
      "lesson_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  lesson_submissions: {
    columns: [
      "tenant_id",
      "id",
      "lesson_id",
      "kind",
      "status",
      "public_text",
      "homework",
      "base_fingerprint",
      "comment_fingerprint",
      "submitted_by",
      "submitted_at",
      "reviewed_by",
      "reviewed_at",
      "reason",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  submission_people: {
    columns: [
      "tenant_id",
      "id",
      "submission_id",
      "participant_id",
      "student_id",
      "attendance",
      "comment",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  lesson_comments: {
    columns: [
      "tenant_id",
      "id",
      "lesson_id",
      "student_id",
      "text",
      "homework",
      "published_by",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  classes: {
    columns: [
      "tenant_id",
      "id",
      "name",
      "course_type_id",
      "teacher_id",
      "location_id",
      "date_from",
      "date_to",
      "status",
      "note",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  class_members: {
    columns: [
      "tenant_id",
      "id",
      "class_id",
      "student_id",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  renewal_reminders: {
    columns: [
      "tenant_id",
      "id",
      "student_id",
      "course_type_id",
      "scope_kind",
      "scope_id",
      "package_ids_json",
      "channel",
      "sent_at",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  followup_notes: {
    columns: [
      "tenant_id",
      "id",
      "student_id",
      "at",
      "content",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  followup_tasks: {
    columns: [
      "tenant_id",
      "id",
      "student_id",
      "title",
      "due_date",
      "assignee_id",
      "legacy_owner",
      "done",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  student_routines: {
    columns: [
      "tenant_id",
      "id",
      "student_id",
      "weekday",
      "time",
      "content",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },
  leads: {
    columns: [
      "tenant_id",
      "id",
      "name",
      "phone_enc",
      "parent_phone_enc",
      "phone_last4",
      "source",
      "stage",
      "next_followup",
      "trial_at",
      "grade",
      "direction",
      "note",
      "student_id",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at",
    ],
    tenant: true,
  },

  backup_runs: {
    columns: ["id", "at", "status", "detail"],
    tenant: false,
  },

};
export const restoreTables = [
  "students",
  "teachers",
  "course_categories",
  "course_types",
  "locations",
  "student_stages",
  "classes",
  "class_members",
  "student_schedule_blocks",
  "student_routines",
  "schedule_templates",
  "schedule_enrollments",
  "packages",
  "lessons",
  "lesson_participants",
  "package_transactions",
  "student_payments",
  "makeup_links",
  "settlements",
  "credit_operations",
  "teacher_rates",
  "teacher_payments",
  "teacher_adjustments",
  "other_costs",
  "payroll_snapshots",
  "lesson_submissions",
  "submission_people",
  "lesson_comments",
  "renewal_reminders",
  "followup_notes",
  "followup_tasks",
  "leads",

  ...Object.keys(creditTables),
];
export const BUSINESS_SETTINGS = [
  "absence_policies",
  "low_balance_threshold",
  "expiry_warning_days",
  "default_unit_minutes",
  "max_debt_units",
];
export const TABLE_LABELS = {
  ...Object.fromEntries(Object.entries(CREDIT_TABLES).map(([name, spec]) => [name, spec.label])),
  students: "学员档案",
  teachers: "教师档案",
  course_categories: "课程大类",
  course_types: "细分课程",
  locations: "教室地点",
  student_stages: "学习阶段",
  student_schedule_blocks: "不可排时段",
  student_routines: "练习与日常安排",
  schedule_templates: "固定模板",
  schedule_enrollments: "模板报名",
  packages: "课时包",
  lessons: "课程",
  lesson_participants: "出勤记录",
  package_transactions: "课时流水",
  student_payments: "学费收款",
  makeup_links: "补课关联",
  settlements: "月度结算",
  credit_operations: "操作幂等记录",
  teacher_rates: "课酬标准",
  teacher_payments: "课酬付款",
  teacher_adjustments: "课酬调整",
  other_costs: "其他成本",
  payroll_snapshots: "锁月课酬快照",
  lesson_submissions: "教师提交",
  submission_people: "逐人提交",
  lesson_comments: "已发布点评",
  classes: "班级",
  class_members: "班级名单",
  renewal_reminders: "续费提醒记录",
  followup_notes: "沟通记录",
  followup_tasks: "跟进任务",
  leads: "招生线索",

  tenant_settings: "业务设置",
};


export const BACKUP_STATUS_LABELS = {
  running: "备份进行中",
  completed: "已完成",
  failed: "失败，后续任务将继续重试",
};

// Installation identity and accounts are included in encrypted full-database snapshots.
backupTables.users.columns.push('disabled_reason');
backupTables.sessions.columns.push('kind');
backupTables.students.columns.push('report_class_id','source_lead_id','nickname','parent_consent_media');

// Stage3 tool settings are included in encrypted full snapshots. Legacy business restore
// intentionally retains the current institution settings, like account/brand metadata.

Object.assign(backupTables,{
  "stage_rules": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "doc_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "calendar_nodes": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "doc_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "course_rules": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "doc_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "tenant_profile": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "doc_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "tenant_price_lists": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "doc_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "offer_courses": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "subject",
      "name",
      "active",
      "source",
      "doc_json",
      "price_cents",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "stage_types": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "subject",
      "name",
      "active",
      "source",
      "doc_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "report_classes": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "subject",
      "name",
      "active",
      "source",
      "doc_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "report_dimensions": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "class_id",
      "dim_key",
      "retired"
    ]
  },
  "tenant_brand": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "qr_image_id"
    ]
  },
  "gallery_images": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "r2_key",
      "bytes",
      "mime",
      "width",
      "height",
      "tags_json",
      "consent",
      "hidden",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "setting_asset_refs": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "image_id",
      "entity",
      "entity_id"
    ]
  },
  "setting_imports": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "owner_id",
      "rows_json",
      "price_rev",
      "expires_at",
      "consumed"
    ]
  },
  "ai_suggestions": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "user_id",
      "kind",
      "doc_json",
      "created_at",
      "expires_at"
    ]
  },
  "setting_changes": {
    "tenant": true,
    "columns": [
      "tenant_id",
      "id",
      "suggestion_id",
      "payload_json",
      "before_json",
      "after_json",
      "status",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version"
    ]
  }
});

// Stage4 course plans and their immutable snapshots are part of full encrypted backups.
Object.assign(backupTables,{

});

// Stage5 content and dedicated AI state are included in full encrypted snapshots.
Object.assign(backupTables,{

  "ai_settings": {
    "tenant": false,
    "pk": [
      "id"
    ],
    "columns": [
      "id",
      "fast_daily_limit",
      "deep_daily_limit",
      "fast_model",
      "deep_model",
      "version",
      "updated_at",
      "updated_by"
    ]
  },
  "ai_quota_daily": {
    "tenant": true,
    "pk": [
      "tenant_id",
      "id"
    ],
    "columns": [
      "tenant_id",
      "id",
      "date",
      "tier",
      "used"
    ]
  },
  "ai_requests": {
    "tenant": true,
    "pk": [
      "tenant_id",
      "id"
    ],
    "columns": [
      "tenant_id",
      "id",
      "user_id",
      "idem_key",
      "request_hash",
      "path",
      "status",
      "hold_id",
      "deadline_at",
      "response",
      "cache_expires_at",
      "receipt_json",
      "created_at",
      "finished_at",
      "retain_until",
      "version"
    ]
  },
  "ai_quota_holds": {
    "tenant": true,
    "pk": [
      "tenant_id",
      "id"
    ],
    "columns": [
      "tenant_id",
      "id",
      "date",
      "tier",
      "user_id",
      "request_id",
      "status",
      "expires_at",
      "settled_at",
      "created_at"
    ]
  },
  "ai_usage": {
    "tenant": true,
    "pk": [
      "tenant_id",
      "id"
    ],
    "columns": [
      "tenant_id",
      "id",
      "hold_id",
      "request_id",
      "user_id",
      "date",
      "tool",
      "action",
      "tier",
      "model",
      "prompt_tokens",
      "completion_tokens",
      "duration_ms",
      "result",
      "created_at"
    ]
  }
});

backupTables.ai_requests.columns.push('batch_parent_id');

Object.assign(backupTables,{
  "growth_repertoire": {
    "tenant": true,
    "pk": [
      "tenant_id",
      "id"
    ],
    "columns": [
      "tenant_id",
      "id",
      "student_id",
      "name",
      "status",
      "start_date",
      "completed_date",
      "image_ids_json",
      "created_at",
      "created_by",
      "updated_at",
      "updated_by",
      "version",
      "deleted_at"
    ]
  },
  "growth_feedback_copies": {
    "tenant": true,
    "pk": [
      "tenant_id",
      "id"
    ],
    "columns": [
      "tenant_id",
      "id",
      "feedback_id",
      "student_id",
      "actor_id",
      "copied_at"
    ]
  },

});

backupTables.growth_feedback_copies.columns.push('submission_id');

backupTables.lesson_submissions.columns.push("personal_json");
backupTables.lesson_comments.columns.push("feedback_versions_json");

Object.assign(backupTables,{

});

// v0.5 side tables join the full encrypted snapshot, with composite tenant keys.
Object.assign(backupTables,{

});

Object.assign(backupTables,{app_instance:{tenant:false,pk:['id'],columns:['id','tenant_id','initialized_at']},app_state:{tenant:false,pk:['id'],columns:['id','value']}});
backupTables.ai_settings.columns.push('configured');
backupTables.todo_snoozes={tenant:true,pk:['tenant_id','user_id','item_key'],columns:['tenant_id','user_id','item_key','source_version','until_at','version','created_at','updated_at']};

backupTables.makeup_decisions={tenant:true,pk:['tenant_id','id'],columns:['tenant_id','id','skipped','reason','version','created_at','created_by','updated_at','updated_by']};

// 0033：线索回访记录（只追加，无 version/deleted_at）。
backupTables.lead_followups={tenant:true,pk:['tenant_id','id'],columns:['tenant_id','id','lead_id','actor_id','at','channel','content','next_followup','created_at']};

// 0036：显示覆盖与校区账号/老师标签必须完整往返。
backupTables.students.columns.push('view_options');
backupTables.users.columns.push('scope_campus');
backupTables.teachers.columns.push('campuses');

backupTables.assistant_feedback={tenant:true,pk:['tenant_id','id'],columns:['tenant_id','id','user_id','request_id','card_id','card_kind','action','target_type','target_id','created_at']};
backupTables.ai_usage.columns.push('tools_json','input_hash','assistant_cards');
