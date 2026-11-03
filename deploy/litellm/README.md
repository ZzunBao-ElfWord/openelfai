# LiteLLM 网关：池化 / 路由 / 缓存 / 降级

本目录是 openelf-api 的上游模型网关（默认 `127.0.0.1:4000`）。openelf-api 只把它当 OpenAI 兼容端点，
真正的"Key 调度"都在这一层完成 —— **不要在 Node 里再写一套选择器**。

| 文件 | 用途 |
|---|---|
| `config.yaml` | **当前生效配置**：DeepSeek / 豆包 / 通义 各 2 条 deployment（Key 池化）+ Redis 精确缓存 + 重试冷却 |
| `config.single-key.yaml` | 改造前的单 Key 版本，**回滚用** |
| `docker-compose.yml` | 编排：litellm + 内置 redis（缓存与冷却状态） |
| `docker-compose.single-key.yml` | 改造前的 compose（无 redis），回滚用 |
| `config.pool.example.yaml` | 配置样例（仅供对照阅读，不参与运行） |

### 回滚（一条命令）

```bash
cd deploy/litellm
cp config.single-key.yaml config.yaml && cp docker-compose.single-key.yml docker-compose.yml && docker compose up -d
```

---

## 0. 池化是怎么做到"缺 Key 也不炸"的

`config.yaml` 里每个池化厂商有两条 deployment，分别读 `VENDOR_API_KEY_1` / `VENDOR_API_KEY_2`；
`docker-compose.yml` 里这样映射：

```yaml
- DEEPSEEK_API_KEY_1=${DEEPSEEK_API_KEY_1:-${DEEPSEEK_API_KEY}}
- DEEPSEEK_API_KEY_2=${DEEPSEEK_API_KEY_2:-${DEEPSEEK_API_KEY}}
```

- 只配了旧的 `DEEPSEEK_API_KEY` → 两条 deployment 指向同一把 Key，等价单 Key，**不会启动失败**；
- 再配一把 `DEEPSEEK_API_KEY_2` → 立刻变成真池（权重 3:1，各自 rpm 300）。

## 1. Key 池化

同一个 `model_name` 写多条 deployment，各自的 `api_key` / `rpm` / `weight`：

```yaml
model_list:
  - model_name: deepseek/deepseek-chat
    litellm_params: { model: deepseek/deepseek-chat, api_key: os.environ/DEEPSEEK_API_KEY_1, rpm: 300, weight: 3 }
  - model_name: deepseek/deepseek-chat
    litellm_params: { model: deepseek/deepseek-chat, api_key: os.environ/DEEPSEEK_API_KEY_2, rpm: 300, weight: 1 }
```

`routing_strategy: simple-shuffle`（官方推荐）会按 `weight`/`rpm` 加权；`allowed_fails` + `cooldown_time`
让坏 Key 自动冷却，流量切到同组另一把。

**多实例部署必须配 `router_settings.redis_*`**：冷却与用量计数要跨实例共享，否则各算各的
（与后台那条"限流按路由隔离"的教训同类）。

## 2. 缓存：只用精确匹配

```yaml
litellm_settings:
  cache: true
  cache_params: { type: redis, host: ..., port: ..., ttl: 600 }
```

**不要开语义缓存**（`redis-semantic` / `qdrant-semantic` / `valkey-semantic`）：官方文档明确说明，
多轮/Agent 工具调用场景下相邻两轮 embedding 相似度 ~0.99，会回放上一轮的回复，表现为
"Agent 反复调同一个工具"。我们就是多轮 + 工具调用，属于它点名不适用的场景。

另一半工作在应用侧：厂商的前缀缓存要求 prompt 前缀逐字节稳定，`elf-chat` 里不要把时间戳、
动态记忆插到 system prompt 前面。

## 3. 后台管理 Key（可选）

`general_settings.store_model_in_db: true` + `database_url` 后，可通过 Admin API 动态增删 deployment：

```bash
curl -X POST localhost:4000/model/new -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
  -d '{"model_name":"deepseek/deepseek-chat","litellm_params":{"model":"deepseek/deepseek-chat","api_key":"sk-..."}}'
```

注意 LiteLLM 会自建 `LiteLLM_*` 表，需要把该库纳入备份。

## 4. 上线前验证（服务器上执行）

```bash
docker compose up -d

# ① 池化：同一 model 应有多个 deployment
curl -s -H "Authorization: Bearer $LITELLM_MASTER_KEY" localhost:4000/model/info \
  | jq '[.data[] | select(.model_name=="deepseek/deepseek-chat")] | length'

# ② 故障切换：把 KEY_1 换成无效值后请求仍应成功（走 KEY_2），日志出现 cooldown
curl -s localhost:4000/v1/chat/completions -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
  -d '{"model":"deepseek/deepseek-chat","messages":[{"role":"user","content":"hi"}]}' | jq -r '.choices[0].message.content'

# ③ 缓存：同一请求打两次，第二次应命中
curl -s -D- -o /dev/null localhost:4000/v1/chat/completions -H "Authorization: Bearer $LITELLM_MASTER_KEY" \
  -d '{"model":"deepseek/deepseek-chat","messages":[{"role":"user","content":"ping"}]}' | grep -i x-litellm-cache
```

本地无 Docker 时，可用 `uv tool install litellm==1.66.0 --with ...` 在 Windows 上跑（Linux 更省事）；
验证脚本见仓库外 `C:\openelf-local\mock-llm`（假上游：坏 Key 返 429、好 Key 返 200）。
