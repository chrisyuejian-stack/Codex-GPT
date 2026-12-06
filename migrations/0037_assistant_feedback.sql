-- 0037 已在 Antigravity assistant-spec 分支登记。审计只保存哈希与卡片元数据。
CREATE TABLE assistant_feedback (
 tenant_id TEXT NOT NULL REFERENCES tenants(id), id TEXT NOT NULL,
 user_id TEXT NOT NULL, request_id TEXT NOT NULL, card_id TEXT NOT NULL,
 card_kind TEXT NOT NULL CHECK(card_kind IN('open','prefill','copy')),
 action TEXT NOT NULL CHECK(action IN('adopted','dismissed','saved','copied')),
 target_type TEXT, target_id TEXT, created_at INTEGER NOT NULL,
 PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,request_id,card_id,action)
);
CREATE INDEX assistant_feedback_by_time ON assistant_feedback(tenant_id,created_at);
ALTER TABLE ai_usage ADD COLUMN tools_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE ai_usage ADD COLUMN input_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_usage ADD COLUMN assistant_cards TEXT NOT NULL DEFAULT '[]';
CREATE INDEX ai_usage_assistant_request ON ai_usage(tenant_id,request_id,user_id);
