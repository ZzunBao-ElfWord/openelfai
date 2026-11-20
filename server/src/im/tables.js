'use strict';

/// IM 数据表：人与 AI 共用一套会话/成员/消息模型。
/// 与交易环境无关（切 Sandbox/Production 不切聊天记录），因此不加 environment 列。
const IM_TABLES = [
  `CREATE TABLE IF NOT EXISTS im_conversations (
    id CHAR(36) PRIMARY KEY,
    kind VARCHAR(8) NOT NULL,
    title VARCHAR(80) NOT NULL DEFAULT '',
    avatar_url VARCHAR(512) NULL,
    owner_id VARCHAR(40) NULL,
    last_seq BIGINT UNSIGNED NOT NULL DEFAULT 0,
    last_message_at BIGINT NOT NULL DEFAULT 0,
    last_preview VARCHAR(120) NOT NULL DEFAULT '',
    member_count INT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    INDEX idx_im_conv_recent (last_message_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS im_members (
    conversation_id CHAR(36) NOT NULL,
    member_type VARCHAR(8) NOT NULL,
    member_id VARCHAR(40) NOT NULL,
    role VARCHAR(8) NOT NULL DEFAULT 'member',
    last_read_seq BIGINT UNSIGNED NOT NULL DEFAULT 0,
    unread_count INT NOT NULL DEFAULT 0,
    muted_until BIGINT NULL,
    activity VARCHAR(12) NOT NULL DEFAULT 'normal',
    turn_limit INT NOT NULL DEFAULT 3,
    joined_at BIGINT NOT NULL,
    PRIMARY KEY (conversation_id, member_type, member_id),
    INDEX idx_im_member_peer (member_type, member_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS im_messages (
    id CHAR(36) PRIMARY KEY,
    conversation_id CHAR(36) NOT NULL,
    seq BIGINT UNSIGNED NOT NULL,
    sender_type VARCHAR(8) NOT NULL,
    sender_id VARCHAR(40) NOT NULL,
    kind VARCHAR(12) NOT NULL DEFAULT 'text',
    body TEXT NOT NULL,
    meta TEXT NULL,
    client_msg_id VARCHAR(64) NULL,
    state VARCHAR(12) NOT NULL DEFAULT 'sent',
    created_at BIGINT NOT NULL,
    UNIQUE KEY uq_im_msg_seq (conversation_id, seq),
    UNIQUE KEY uq_im_msg_client (conversation_id, sender_type, sender_id, client_msg_id),
    INDEX idx_im_msg_conv (conversation_id, seq)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // 1v1 会话唯一性：两个成员键按字典序落库，谁先发起都指向同一个会话。
  `CREATE TABLE IF NOT EXISTS im_directs (
    a_key VARCHAR(48) NOT NULL,
    b_key VARCHAR(48) NOT NULL,
    conversation_id CHAR(36) NOT NULL,
    PRIMARY KEY (a_key, b_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // 通讯录只覆盖三类关系：自己持有的 AI、官方 AI、已通过申请的人。
  `CREATE TABLE IF NOT EXISTS im_contacts (
    owner_type VARCHAR(8) NOT NULL,
    owner_id VARCHAR(40) NOT NULL,
    peer_type VARCHAR(8) NOT NULL,
    peer_id VARCHAR(40) NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'pending',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (owner_type, owner_id, peer_type, peer_id),
    INDEX idx_im_contact_peer (peer_type, peer_id, status)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // 端到端加密：只存设备公钥，私钥永远留在客户端安全存储里。
  // 服务端用它下发给会话对端，但不会生成、保存或使用任何私钥。
  `CREATE TABLE IF NOT EXISTS im_device_keys (
    user_id VARCHAR(40) NOT NULL,
    device_id VARCHAR(64) NOT NULL,
    public_key VARCHAR(128) NOT NULL,
    algorithm VARCHAR(24) NOT NULL DEFAULT 'x25519',
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    PRIMARY KEY (user_id, device_id),
    INDEX idx_im_device_user (user_id, updated_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // 单只 AI 的当日用量：群聊回复与主动消息共用一份预算。
  `CREATE TABLE IF NOT EXISTS im_agent_usage (
    elf_id VARCHAR(40) NOT NULL,
    day CHAR(10) NOT NULL,
    messages INT NOT NULL DEFAULT 0,
    cost_micro BIGINT UNSIGNED NOT NULL DEFAULT 0,
    proactive_count INT NOT NULL DEFAULT 0,
    PRIMARY KEY (elf_id, day)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

module.exports = { IM_TABLES };
