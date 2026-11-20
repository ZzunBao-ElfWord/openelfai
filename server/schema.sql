
/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;
DROP TABLE IF EXISTS `admin_audit_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `admin_audit_logs` (
  `id` char(32) NOT NULL,
  `actor_id` varchar(40) NOT NULL DEFAULT '',
  `actor_name` varchar(64) NOT NULL DEFAULT '',
  `role` varchar(16) NOT NULL DEFAULT '',
  `method` varchar(8) NOT NULL,
  `path` varchar(255) NOT NULL,
  `status` int(11) NOT NULL,
  `ip` varchar(64) NOT NULL DEFAULT '',
  `ua` varchar(255) NOT NULL DEFAULT '',
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `idx_admin_audit_created` (`created_at`),
  KEY `idx_admin_audit_actor` (`actor_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `admin_users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `admin_users` (
  `id` char(32) NOT NULL,
  `username` varchar(64) NOT NULL,
  `password_hash` varchar(80) NOT NULL,
  `role` varchar(16) NOT NULL,
  `pwd_changed_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `app_configs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `app_configs` (
  `cfg_key` varchar(64) NOT NULL,
  `cfg_group` varchar(32) NOT NULL,
  `label` varchar(64) NOT NULL,
  `value_type` varchar(16) NOT NULL,
  `value_text` mediumtext NOT NULL,
  `remark` varchar(255) NOT NULL DEFAULT '',
  `updated_by` varchar(64) NOT NULL DEFAULT '',
  `updated_at` bigint(20) NOT NULL DEFAULT 0,
  PRIMARY KEY (`cfg_key`),
  KEY `idx_app_configs_group` (`cfg_group`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `app_documents`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `app_documents` (
  `id` char(32) NOT NULL,
  `slug` varchar(32) NOT NULL,
  `title` varchar(64) NOT NULL,
  `version` int(11) NOT NULL,
  `format` varchar(16) NOT NULL DEFAULT 'text',
  `content` mediumtext NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'draft',
  `effective_at` bigint(20) DEFAULT NULL,
  `published_at` bigint(20) DEFAULT NULL,
  `published_by` varchar(64) NOT NULL DEFAULT '',
  `created_at` bigint(20) NOT NULL DEFAULT 0,
  `updated_at` bigint(20) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_app_documents_slug_version` (`slug`,`version`),
  KEY `idx_app_documents_slug_status` (`slug`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `apple_iap_sandbox_transactions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `apple_iap_sandbox_transactions` (
  `transaction_id` varchar(64) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `product_id` varchar(120) NOT NULL,
  `diamonds` int(10) unsigned NOT NULL,
  `environment` varchar(20) NOT NULL,
  `purchased_at` bigint(20) DEFAULT NULL,
  `created_at` varchar(32) NOT NULL,
  PRIMARY KEY (`transaction_id`),
  KEY `idx_sandbox_iap_user` (`user_id`),
  CONSTRAINT `fk_sandbox_iap_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `apple_iap_sandbox_wallets`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `apple_iap_sandbox_wallets` (
  `user_id` varchar(40) NOT NULL,
  `diamonds` bigint(20) unsigned NOT NULL DEFAULT 0,
  `total_recharged` bigint(20) unsigned NOT NULL DEFAULT 0,
  `updated_at` varchar(32) NOT NULL,
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_sandbox_wallet_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `apple_iap_transactions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `apple_iap_transactions` (
  `transaction_id` varchar(64) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `product_id` varchar(120) NOT NULL,
  `diamonds` int(10) unsigned NOT NULL,
  `environment` varchar(20) NOT NULL,
  `purchased_at` bigint(20) DEFAULT NULL,
  `created_at` varchar(32) NOT NULL,
  PRIMARY KEY (`transaction_id`),
  KEY `idx_apple_iap_user` (`user_id`),
  CONSTRAINT `fk_apple_iap_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `character_batches`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `character_batches` (
  `id` char(32) NOT NULL,
  `name` varchar(64) NOT NULL,
  `style` varchar(24) NOT NULL,
  `count` int(11) NOT NULL,
  `seed_start` bigint(20) NOT NULL,
  `sheet_key` varchar(128) DEFAULT NULL,
  `created_by` varchar(40) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_character_batches_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `character_cards`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `character_cards` (
  `id` char(36) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `name` varchar(64) NOT NULL,
  `source` varchar(16) NOT NULL DEFAULT 'text',
  `style` varchar(24) NOT NULL DEFAULT 'general',
  `prompt` text DEFAULT NULL,
  `persona` text DEFAULT NULL,
  `fear` text DEFAULT NULL,
  `habit` text DEFAULT NULL,
  `traits` longtext DEFAULT NULL,
  `seed` bigint(20) NOT NULL DEFAULT 0,
  `status` varchar(16) NOT NULL DEFAULT 'draft',
  `image_key` varchar(128) DEFAULT NULL,
  `thumb_key` varchar(128) DEFAULT NULL,
  `composition_hash` char(64) DEFAULT NULL,
  `rarity_tier` varchar(16) DEFAULT NULL,
  `rarity_score` int(11) NOT NULL DEFAULT 0,
  `generated_at` bigint(20) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_character_composition` (`composition_hash`),
  KEY `idx_character_user` (`user_id`,`updated_at`),
  KEY `idx_character_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `character_compositions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `character_compositions` (
  `composition_hash` char(64) NOT NULL,
  `card_id` char(36) NOT NULL,
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`composition_hash`),
  KEY `idx_character_comp_card` (`card_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `character_mints`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `character_mints` (
  `id` char(36) NOT NULL,
  `card_id` char(36) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `token_id` bigint(20) NOT NULL,
  `work_hash` char(64) DEFAULT NULL,
  `dci_id` varchar(128) DEFAULT NULL,
  `ant_tx_hash` varchar(128) DEFAULT NULL,
  `auth_id` bigint(20) DEFAULT NULL,
  `tx_hash` varchar(128) DEFAULT NULL,
  `contract_no` varchar(128) DEFAULT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `error` varchar(255) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_character_mint_card` (`card_id`),
  UNIQUE KEY `uk_character_mint_token` (`token_id`),
  KEY `idx_character_mint_user` (`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `character_parts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `character_parts` (
  `id` varchar(64) NOT NULL,
  `slot` varchar(24) NOT NULL,
  `name` varchar(64) NOT NULL,
  `weight` int(11) NOT NULL DEFAULT 1,
  `rarity` varchar(16) NOT NULL DEFAULT 'common',
  `draw` longtext DEFAULT NULL,
  `sort` int(11) NOT NULL DEFAULT 0,
  `status` varchar(16) NOT NULL DEFAULT 'active',
  PRIMARY KEY (`id`),
  KEY `idx_character_parts_slot` (`slot`,`sort`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `character_runs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `character_runs` (
  `id` char(36) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `card_id` char(36) DEFAULT NULL,
  `action` varchar(16) NOT NULL,
  `status` varchar(16) NOT NULL,
  `cost_micro` bigint(20) NOT NULL DEFAULT 0,
  `duration_ms` int(11) NOT NULL DEFAULT 0,
  `error` varchar(255) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_character_run_user` (`user_id`,`created_at`),
  KEY `idx_character_run_card` (`card_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `character_series`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `character_series` (
  `id` char(36) NOT NULL,
  `name` varchar(64) NOT NULL,
  `style` varchar(24) NOT NULL,
  `total` int(11) NOT NULL,
  `seed_start` bigint(20) NOT NULL,
  `cover_key` varchar(128) DEFAULT NULL,
  `ip_owner` varchar(128) DEFAULT NULL,
  `contract_no` varchar(128) DEFAULT NULL,
  `scope` tinyint(4) DEFAULT NULL,
  `max_mint` int(11) DEFAULT NULL,
  `start_time` bigint(20) DEFAULT NULL,
  `end_time` bigint(20) DEFAULT NULL,
  `auth_id` bigint(20) DEFAULT NULL,
  `auth_status` varchar(16) NOT NULL DEFAULT 'none',
  `status` varchar(16) NOT NULL DEFAULT 'draft',
  `treasury_address` varchar(64) DEFAULT NULL,
  `created_by` varchar(40) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_character_series_created` (`created_at`),
  KEY `idx_character_series_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `character_series_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `character_series_items` (
  `id` char(36) NOT NULL,
  `series_id` char(36) NOT NULL,
  `idx` int(11) NOT NULL,
  `seed` bigint(20) NOT NULL,
  `composition_hash` char(64) DEFAULT NULL,
  `image_key` varchar(128) DEFAULT NULL,
  `thumb_key` varchar(128) DEFAULT NULL,
  `work_hash` char(64) DEFAULT NULL,
  `token_id` bigint(20) DEFAULT NULL,
  `tx_hash` varchar(128) DEFAULT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `error` varchar(255) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_character_series_item_idx` (`series_id`,`idx`),
  UNIQUE KEY `uk_character_series_item_token` (`token_id`),
  KEY `idx_character_series_item_status` (`series_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `character_token_alloc`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `character_token_alloc` (
  `id` tinyint(4) NOT NULL,
  `next_id` bigint(20) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `civitai_favorites`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `civitai_favorites` (
  `id` varchar(48) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `model_id` bigint(20) NOT NULL,
  `version_id` bigint(20) NOT NULL DEFAULT 0,
  `name` varchar(200) NOT NULL,
  `type` varchar(24) NOT NULL DEFAULT 'LORA',
  `base_model` varchar(40) NOT NULL DEFAULT '',
  `download_url` varchar(500) NOT NULL DEFAULT '',
  `thumb_url` varchar(500) NOT NULL DEFAULT '',
  `comfy_name` varchar(120) NOT NULL DEFAULT '',
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_model_version` (`user_id`,`model_id`,`version_id`),
  KEY `idx_civitai_user` (`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `compliance_blocks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `compliance_blocks` (
  `user_id` varchar(40) NOT NULL,
  `target_type` varchar(16) NOT NULL,
  `target_id` varchar(160) NOT NULL,
  `created_at` varchar(32) NOT NULL,
  PRIMARY KEY (`user_id`,`target_type`,`target_id`),
  KEY `idx_blocks_target` (`target_type`,`target_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `compliance_reports`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `compliance_reports` (
  `id` varchar(48) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `target_type` varchar(16) NOT NULL,
  `target_id` varchar(160) NOT NULL,
  `reason` varchar(32) NOT NULL,
  `detail` varchar(500) NOT NULL DEFAULT '',
  `state` varchar(16) NOT NULL DEFAULT 'open',
  `environment` varchar(20) NOT NULL DEFAULT 'Production',
  `created_at` varchar(32) NOT NULL,
  `resolved_at` varchar(32) DEFAULT NULL,
  `resolved_by` varchar(64) DEFAULT NULL,
  `resolution` varchar(32) DEFAULT NULL,
  `note` varchar(500) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_reports_state_created` (`state`,`created_at`),
  KEY `idx_reports_target` (`target_type`,`target_id`),
  KEY `idx_reports_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dev_earnings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dev_earnings` (
  `id` char(36) NOT NULL,
  `developer_id` varchar(40) NOT NULL,
  `capability_id` varchar(40) NOT NULL,
  `book_id` varchar(40) NOT NULL,
  `buyer_id` varchar(40) NOT NULL,
  `gross_diamonds` int(11) NOT NULL,
  `developer_cents` bigint(20) NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `settle_at` bigint(20) NOT NULL,
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dev_earning_book` (`book_id`),
  KEY `idx_dev_earning_dev` (`developer_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dev_skill_defs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dev_skill_defs` (
  `id` varchar(40) NOT NULL,
  `developer_id` varchar(40) NOT NULL,
  `slug` varchar(32) NOT NULL,
  `name` varchar(64) NOT NULL,
  `track` varchar(24) NOT NULL,
  `kind` varchar(16) NOT NULL DEFAULT 'skill',
  `summary` varchar(280) NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'draft',
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  `price_diamonds` int(11) NOT NULL DEFAULT 0,
  `definition` longtext DEFAULT NULL,
  `review_note` varchar(255) DEFAULT NULL,
  `approved_at` bigint(20) DEFAULT NULL,
  `install_count` int(11) NOT NULL DEFAULT 0,
  `sales_count` int(11) NOT NULL DEFAULT 0,
  `call_count` int(11) NOT NULL DEFAULT 0,
  `earnings_cents` bigint(20) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dev_skill_slug` (`developer_id`,`slug`),
  KEY `idx_dev_skill_dev` (`developer_id`,`updated_at`),
  KEY `idx_dev_skill_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dev_skill_runs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dev_skill_runs` (
  `id` char(36) NOT NULL,
  `skill_id` varchar(40) NOT NULL,
  `version_id` char(36) NOT NULL,
  `developer_id` varchar(40) NOT NULL,
  `mode` varchar(16) NOT NULL,
  `status` varchar(16) NOT NULL,
  `input_json` longtext DEFAULT NULL,
  `output_json` longtext DEFAULT NULL,
  `error` varchar(255) DEFAULT NULL,
  `llm_calls` int(11) NOT NULL DEFAULT 0,
  `duration_ms` int(11) NOT NULL DEFAULT 0,
  `created_at` bigint(20) NOT NULL,
  `runner_id` varchar(40) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_dev_run_dev_time` (`developer_id`,`created_at`),
  KEY `idx_dev_run_skill` (`skill_id`,`created_at`),
  KEY `idx_dev_run_runner_time` (`runner_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `dev_skill_versions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `dev_skill_versions` (
  `id` char(36) NOT NULL,
  `skill_id` varchar(40) NOT NULL,
  `version` int(11) NOT NULL,
  `manifest` longtext NOT NULL,
  `source` longtext NOT NULL,
  `source_hash` char(64) NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'draft',
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_dev_skill_version` (`skill_id`,`version`),
  KEY `idx_dev_version_skill` (`skill_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `elf_knowledge_config`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `elf_knowledge_config` (
  `environment` varchar(16) NOT NULL DEFAULT 'Production',
  `elf_id` varchar(160) NOT NULL,
  `enabled` tinyint(1) NOT NULL DEFAULT 0,
  `updated_by` varchar(64) NOT NULL DEFAULT '',
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`environment`,`elf_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `elf_memory`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `elf_memory` (
  `id` varchar(48) NOT NULL,
  `elf_id` varchar(160) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `fact` varchar(300) NOT NULL,
  `source` varchar(16) NOT NULL DEFAULT 'chat',
  `confidence` int(11) NOT NULL DEFAULT 1,
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_memory_pair` (`elf_id`,`user_id`,`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `elf_memory_quota`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `elf_memory_quota` (
  `id` varchar(200) NOT NULL,
  `elf_id` varchar(160) NOT NULL,
  `calls` int(11) NOT NULL DEFAULT 0,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_memory_quota_elf` (`elf_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `generator_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `generator_items` (
  `id` char(36) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `batch_id` char(36) NOT NULL,
  `idx` int(11) NOT NULL,
  `seed` varchar(160) NOT NULL,
  `traits` longtext DEFAULT NULL,
  `rarity_score` double NOT NULL DEFAULT 0,
  `rarity_tier` varchar(16) NOT NULL DEFAULT 'common',
  `image_key` varchar(128) DEFAULT NULL,
  `thumb_key` varchar(128) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_generator_batch_idx` (`batch_id`,`idx`),
  KEY `idx_generator_item_user` (`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `generator_submissions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `generator_submissions` (
  `id` char(36) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `payload` longtext DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_generator_sub_user` (`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `generator_weights`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `generator_weights` (
  `user_id` varchar(40) NOT NULL,
  `layer_id` varchar(24) NOT NULL,
  `trait_id` varchar(24) NOT NULL,
  `weight` int(11) NOT NULL DEFAULT 0,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`user_id`,`layer_id`,`trait_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `identity_portraits`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `identity_portraits` (
  `user_id` varchar(40) NOT NULL,
  `mime` varchar(32) NOT NULL,
  `sha256` char(64) NOT NULL,
  `cipher` mediumtext NOT NULL,
  `consent_version` varchar(32) NOT NULL,
  `created_at` bigint(20) NOT NULL,
  `used_at` bigint(20) DEFAULT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `identity_verifications`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `identity_verifications` (
  `user_id` varchar(40) NOT NULL,
  `status` varchar(16) NOT NULL,
  `masked_name` varchar(32) NOT NULL,
  `masked_id_number` varchar(32) NOT NULL,
  `provider` varchar(32) NOT NULL,
  `provider_request_id` varchar(128) DEFAULT NULL,
  `verified_at` varchar(32) NOT NULL,
  `updated_at` varchar(32) NOT NULL,
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_identity_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `im_agent_usage`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `im_agent_usage` (
  `elf_id` varchar(40) NOT NULL,
  `day` char(10) NOT NULL,
  `messages` int(11) NOT NULL DEFAULT 0,
  `cost_micro` bigint(20) unsigned NOT NULL DEFAULT 0,
  `proactive_count` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`elf_id`,`day`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `im_contacts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `im_contacts` (
  `owner_type` varchar(8) NOT NULL,
  `owner_id` varchar(40) NOT NULL,
  `peer_type` varchar(8) NOT NULL,
  `peer_id` varchar(40) NOT NULL,
  `status` varchar(12) NOT NULL DEFAULT 'pending',
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`owner_type`,`owner_id`,`peer_type`,`peer_id`),
  KEY `idx_im_contact_peer` (`peer_type`,`peer_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `im_conversations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `im_conversations` (
  `id` char(36) NOT NULL,
  `kind` varchar(8) NOT NULL,
  `title` varchar(80) NOT NULL DEFAULT '',
  `avatar_url` varchar(512) DEFAULT NULL,
  `owner_id` varchar(40) DEFAULT NULL,
  `last_seq` bigint(20) unsigned NOT NULL DEFAULT 0,
  `last_message_at` bigint(20) NOT NULL DEFAULT 0,
  `last_preview` varchar(120) NOT NULL DEFAULT '',
  `member_count` int(11) NOT NULL DEFAULT 0,
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_im_conv_recent` (`last_message_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `im_device_keys`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `im_device_keys` (
  `user_id` varchar(40) NOT NULL,
  `device_id` varchar(64) NOT NULL,
  `public_key` varchar(128) NOT NULL,
  `algorithm` varchar(24) NOT NULL DEFAULT 'x25519',
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`user_id`,`device_id`),
  KEY `idx_im_device_user` (`user_id`,`updated_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `im_directs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `im_directs` (
  `a_key` varchar(48) NOT NULL,
  `b_key` varchar(48) NOT NULL,
  `conversation_id` char(36) NOT NULL,
  PRIMARY KEY (`a_key`,`b_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `im_members`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `im_members` (
  `conversation_id` char(36) NOT NULL,
  `member_type` varchar(8) NOT NULL,
  `member_id` varchar(40) NOT NULL,
  `role` varchar(8) NOT NULL DEFAULT 'member',
  `last_read_seq` bigint(20) unsigned NOT NULL DEFAULT 0,
  `unread_count` int(11) NOT NULL DEFAULT 0,
  `muted_until` bigint(20) DEFAULT NULL,
  `activity` varchar(12) NOT NULL DEFAULT 'normal',
  `turn_limit` int(11) NOT NULL DEFAULT 3,
  `joined_at` bigint(20) NOT NULL,
  PRIMARY KEY (`conversation_id`,`member_type`,`member_id`),
  KEY `idx_im_member_peer` (`member_type`,`member_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `im_messages`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `im_messages` (
  `id` char(36) NOT NULL,
  `conversation_id` char(36) NOT NULL,
  `seq` bigint(20) unsigned NOT NULL,
  `sender_type` varchar(8) NOT NULL,
  `sender_id` varchar(40) NOT NULL,
  `kind` varchar(12) NOT NULL DEFAULT 'text',
  `body` text NOT NULL,
  `meta` text DEFAULT NULL,
  `client_msg_id` varchar(64) DEFAULT NULL,
  `state` varchar(12) NOT NULL DEFAULT 'sent',
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_im_msg_seq` (`conversation_id`,`seq`),
  UNIQUE KEY `uq_im_msg_client` (`conversation_id`,`sender_type`,`sender_id`,`client_msg_id`),
  KEY `idx_im_msg_conv` (`conversation_id`,`seq`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `knowledge_chunks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `knowledge_chunks` (
  `id` varchar(64) NOT NULL,
  `doc_id` varchar(48) NOT NULL,
  `seq` int(11) NOT NULL,
  `title` varchar(200) NOT NULL,
  `source_url` varchar(500) NOT NULL DEFAULT '',
  `category` varchar(32) NOT NULL DEFAULT '',
  `text` text NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_chunks_doc` (`doc_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `knowledge_docs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `knowledge_docs` (
  `id` varchar(48) NOT NULL,
  `category` varchar(32) NOT NULL,
  `vendor` varchar(32) NOT NULL DEFAULT '',
  `title` varchar(200) NOT NULL,
  `source_url` varchar(500) NOT NULL DEFAULT '',
  `content` mediumtext NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'active',
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_knowledge_status` (`status`,`category`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `media_daily_usage`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `media_daily_usage` (
  `id` varchar(120) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `kind` varchar(16) NOT NULL,
  `day` varchar(8) NOT NULL,
  `calls` int(11) NOT NULL DEFAULT 0,
  `units` int(11) NOT NULL DEFAULT 0,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_media_user_day` (`user_id`,`day`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `payment_ledger`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `payment_ledger` (
  `environment` varchar(16) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `event_id` varchar(160) NOT NULL,
  `type` varchar(24) NOT NULL,
  `amount` bigint(20) NOT NULL,
  `balance_after` bigint(20) unsigned NOT NULL,
  `debt_after` bigint(20) unsigned NOT NULL,
  `note` varchar(255) NOT NULL,
  `created_at` varchar(32) NOT NULL,
  PRIMARY KEY (`environment`,`user_id`,`event_id`),
  KEY `idx_payment_logs` (`environment`,`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `payment_objects`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `payment_objects` (
  `environment` varchar(16) NOT NULL,
  `kind` varchar(24) NOT NULL,
  `object_id` varchar(160) NOT NULL,
  `owner_id` varchar(40) DEFAULT NULL,
  `ref_id` varchar(160) DEFAULT NULL,
  `state` varchar(24) NOT NULL DEFAULT '',
  `payload` longtext NOT NULL,
  `updated_at` varchar(32) NOT NULL,
  PRIMARY KEY (`environment`,`kind`,`object_id`),
  KEY `idx_payment_owner` (`environment`,`kind`,`owner_id`),
  KEY `idx_payment_state` (`environment`,`kind`,`state`),
  KEY `idx_payment_ref` (`environment`,`kind`,`ref_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `payment_wallet_meta`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `payment_wallet_meta` (
  `environment` varchar(16) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `total_spent` bigint(20) unsigned NOT NULL DEFAULT 0,
  `refund_debt` bigint(20) unsigned NOT NULL DEFAULT 0,
  `earnings_fen` bigint(20) unsigned NOT NULL DEFAULT 0,
  `version` bigint(20) unsigned NOT NULL DEFAULT 0,
  `pending_cents` bigint(20) unsigned NOT NULL DEFAULT 0,
  `available_cents` bigint(20) unsigned NOT NULL DEFAULT 0,
  `withdrawn_cents` bigint(20) unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY (`environment`,`user_id`),
  KEY `fk_payment_meta_user` (`user_id`),
  CONSTRAINT `fk_payment_meta_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_api_keys`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_api_keys` (
  `id` char(36) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `name` varchar(64) NOT NULL,
  `key_prefix` varchar(16) NOT NULL,
  `key_hash` char(64) NOT NULL,
  `allowed_models` varchar(512) DEFAULT NULL,
  `monthly_budget_micro` bigint(20) unsigned NOT NULL DEFAULT 0,
  `qps_limit` int(11) NOT NULL DEFAULT 5,
  `ip_allowlist` varchar(512) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  `last_used_at` bigint(20) DEFAULT NULL,
  `revoked_at` bigint(20) DEFAULT NULL,
  `key_cipher` text DEFAULT NULL,
  `is_default` tinyint(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `key_hash` (`key_hash`),
  KEY `idx_keys_user` (`user_id`),
  CONSTRAINT `fk_keys_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_developers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_developers` (
  `user_id` varchar(40) NOT NULL,
  `real_name` varchar(64) NOT NULL,
  `purpose` varchar(255) NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `tier` varchar(16) NOT NULL DEFAULT 'standard',
  `created_at` bigint(20) NOT NULL,
  `approved_at` bigint(20) DEFAULT NULL,
  `subject_type` varchar(16) NOT NULL DEFAULT 'individual',
  `org_name` varchar(128) DEFAULT NULL,
  `org_license_no` varchar(32) DEFAULT NULL,
  `org_contact` varchar(64) DEFAULT NULL,
  `agreement_version` varchar(32) DEFAULT NULL,
  `agreement_at` bigint(20) DEFAULT NULL,
  `review_note` varchar(255) DEFAULT NULL,
  `reviewed_at` bigint(20) DEFAULT NULL,
  `updated_at` bigint(20) DEFAULT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_freezes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_freezes` (
  `request_id` char(36) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `amount_micro` bigint(20) unsigned NOT NULL,
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`request_id`),
  KEY `idx_freezes_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_ledger`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_ledger` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` varchar(40) NOT NULL,
  `key_id` char(36) DEFAULT NULL,
  `request_id` char(36) DEFAULT NULL,
  `type` varchar(16) NOT NULL,
  `delta_micro` bigint(20) NOT NULL,
  `balance_after` bigint(20) unsigned NOT NULL,
  `note` varchar(255) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_ledger_user_time` (`user_id`,`created_at`)
) ENGINE=InnoDB AUTO_INCREMENT=1313 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_model_catalog`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_model_catalog` (
  `model_id` varchar(64) NOT NULL,
  `vendor` varchar(64) NOT NULL,
  `display_name` varchar(64) NOT NULL,
  `region` varchar(16) NOT NULL,
  `capabilities` varchar(128) NOT NULL,
  `context_tokens` int(11) NOT NULL,
  `kind` varchar(16) NOT NULL DEFAULT 'chat',
  `status` varchar(16) NOT NULL DEFAULT 'active',
  `external_only` tinyint(1) NOT NULL DEFAULT 0,
  PRIMARY KEY (`model_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_model_price`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_model_price` (
  `model_id` varchar(64) NOT NULL,
  `input_micro_per_1m` bigint(20) unsigned NOT NULL,
  `output_micro_per_1m` bigint(20) unsigned NOT NULL,
  `image_micro_per_call` bigint(20) unsigned NOT NULL DEFAULT 0,
  `markup_bp` int(11) NOT NULL DEFAULT 1150,
  `effective_from` bigint(20) NOT NULL,
  PRIMARY KEY (`model_id`,`effective_from`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_requests`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_requests` (
  `id` char(36) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `key_id` char(36) DEFAULT NULL,
  `source` varchar(16) NOT NULL,
  `requested_model` varchar(64) NOT NULL,
  `resolved_model` varchar(64) NOT NULL,
  `prompt_tokens` int(10) unsigned NOT NULL DEFAULT 0,
  `completion_tokens` int(10) unsigned NOT NULL DEFAULT 0,
  `image_count` int(10) unsigned NOT NULL DEFAULT 0,
  `cost_micro` bigint(20) unsigned NOT NULL DEFAULT 0,
  `price_micro` bigint(20) unsigned NOT NULL DEFAULT 0,
  `latency_ms` int(10) unsigned NOT NULL DEFAULT 0,
  `ttft_ms` int(10) unsigned NOT NULL DEFAULT 0,
  `status` varchar(16) NOT NULL,
  `error_code` varchar(32) DEFAULT NULL,
  `estimated` tinyint(1) NOT NULL DEFAULT 0,
  `created_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`,`created_at`),
  KEY `idx_req_model_time` (`resolved_model`,`created_at`),
  KEY `idx_req_user_time` (`user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_topup_orders`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_topup_orders` (
  `id` char(34) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `tier_id` varchar(32) NOT NULL,
  `amount_fen` bigint(20) unsigned NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'pending',
  `app_id` varchar(32) NOT NULL,
  `seller_id` varchar(32) NOT NULL,
  `trade_no` varchar(64) DEFAULT NULL,
  `request_id` varchar(100) NOT NULL,
  `created_at` bigint(20) NOT NULL,
  `paid_at` bigint(20) DEFAULT NULL,
  `expires_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_topup_user_request` (`user_id`,`request_id`),
  KEY `idx_topup_user_status` (`user_id`,`status`,`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_vendor_credentials`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_vendor_credentials` (
  `vendor` varchar(32) NOT NULL,
  `env_var` varchar(64) NOT NULL,
  `key_cipher` text NOT NULL,
  `key_hint` varchar(32) NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'active',
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  `updated_by` varchar(64) NOT NULL,
  `last_test_at` bigint(20) DEFAULT NULL,
  `last_test_result` varchar(16) DEFAULT NULL,
  `last_test_message` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`vendor`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `platform_wallets`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `platform_wallets` (
  `user_id` varchar(40) NOT NULL,
  `balance_micro` bigint(20) unsigned NOT NULL DEFAULT 0,
  `frozen_micro` bigint(20) unsigned NOT NULL DEFAULT 0,
  `total_topup_micro` bigint(20) unsigned NOT NULL DEFAULT 0,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `push_devices`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `push_devices` (
  `platform` varchar(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `registration_id` varchar(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `device_id` varchar(80) NOT NULL,
  `environment` varchar(16) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`platform`,`registration_id`),
  UNIQUE KEY `idx_push_device` (`platform`,`device_id`),
  KEY `idx_push_user` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `refresh_sessions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `refresh_sessions` (
  `id` char(36) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `token_hash` char(64) NOT NULL,
  `device_id` varchar(80) NOT NULL,
  `created_at` bigint(20) NOT NULL,
  `expires_at` bigint(20) NOT NULL,
  `rotated_from` char(36) DEFAULT NULL,
  `revoked_at` bigint(20) DEFAULT NULL,
  `last_used_at` bigint(20) DEFAULT NULL,
  `ip` varchar(64) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `token_hash` (`token_hash`),
  KEY `idx_sessions_user` (`user_id`),
  KEY `idx_sessions_expires` (`expires_at`),
  CONSTRAINT `fk_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sms_codes`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `sms_codes` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `phone` varchar(20) NOT NULL,
  `code_hash` char(64) NOT NULL,
  `expires_at` bigint(20) NOT NULL,
  `attempts` int(11) NOT NULL DEFAULT 0,
  `consumed_at` bigint(20) DEFAULT NULL,
  `created_at` bigint(20) NOT NULL,
  `ip` varchar(64) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_sms_phone_created` (`phone`,`created_at`),
  KEY `idx_sms_ip_created` (`ip`,`created_at`)
) ENGINE=InnoDB AUTO_INCREMENT=91 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `user_mcp_servers`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `user_mcp_servers` (
  `id` varchar(48) NOT NULL,
  `user_id` varchar(40) NOT NULL,
  `name` varchar(64) NOT NULL,
  `url` varchar(500) NOT NULL,
  `auth_header` varchar(64) NOT NULL DEFAULT 'authorization',
  `token_cipher` text DEFAULT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'active',
  `created_at` bigint(20) NOT NULL,
  `updated_at` bigint(20) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_user_mcp` (`user_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `user_wallets`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `user_wallets` (
  `user_id` varchar(40) NOT NULL,
  `diamonds` bigint(20) unsigned NOT NULL DEFAULT 0,
  `total_recharged` bigint(20) unsigned NOT NULL DEFAULT 0,
  `updated_at` varchar(32) NOT NULL,
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_wallet_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8 */;
CREATE TABLE `users` (
  `id` varchar(40) NOT NULL,
  `phone` varchar(20) NOT NULL,
  `nickname` varchar(64) NOT NULL,
  `avatar_initial` varchar(8) NOT NULL,
  `status` varchar(16) NOT NULL DEFAULT 'active',
  `created_at` varchar(32) NOT NULL,
  `last_login_at` varchar(32) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `phone` (`phone`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

