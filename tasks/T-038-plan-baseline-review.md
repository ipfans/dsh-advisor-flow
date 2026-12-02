---
doc-type: task
id: T-038
created: 2026-12-02
mutation: lifecycle
---

# T-038 计划批准前评审与实施基线评审

风险等级: major
风险面: 对外接口、持久化契约、隐私边界
状态: completed

## 背景与目标

- 用户已授权执行英文实施说明；行为以中文设计为准，分歧见 FORK.md。
- 依照 C-036 保留上游插件与 soft 默认，增加独立计划硬门和基线代码评审。
- 承接 R-01-010、R-01-011、R-02-008；方案落点 SOLUTION.md#实施评审。
- 提交基点: feat/plan-baseline-reviews，8111323；仅发布 ipfans fork，不修改 ccll。

## 差距评估

- 上游计划 judge 未接线；HEAD 摘要不能覆盖完整实施周期。
- 既有 README 缺省与兼容声明漂移；十个目标版本需逐一验证。
- 已验证的宿主限制: 0.2.3-alpha.1 发布包在插件加载前初始化失败，详见 COMPATIBILITY.md。

## 收敛方案

- 无分叉点: 用户已指定产品边界，复用咨询引擎与工具守卫。
- 依赖决策: 不新增运行依赖；更新 host peer 范围并固定开发协议包以复现。
- 计划 pre-execute 门先咨询再 next；approved post-execute 同步捕获，保证批次次序。
- 临时索引冻结脏状态；私有会话存储记录两个 ID；不移动用户引用、不使用 appendPluginRecord。
- 基线 diff 与指纹驱动结束评审，失败反对收口，显式 skip 不冒充通过。
- 两项新门独立于 mode；配置与设置卡说明固定失败策略及披露例外。

## 测试计划

- 必锚: R-01-010/AC-01、R-01-010/AC-02、R-01-011/AC-01、R-01-011/AC-02、R-01-011/AC-03、R-01-011/AC-04、R-02-008/AC-01、R-02-008/AC-02。
- 基线测试先见模块缺失红态；隐藏索引标记问题先见内容错误红态，再修复。
- 全套单测、客户端重建、AgentMap、锚点、预期失败账本与独立代码评审。

## 验证矩阵

| 维度 | 适用性/理由 | 可执行证据 |
| --- | --- | --- |
| 成功 | 适用：计划先评审后批准，基线只捕获一次 | `test/implementation-review.test.js::R-01-010/AC-01 R-01-010/AC-02 plan review denies revise/blocked/failure before host approval and proceed preserves approval` |
| 异常 | 适用：Advisor 失败、无基线、失效对象均闭合阻断 | `test/implementation-review.test.js::R-01-011/AC-03 capture failure blocks completion and manual retry cannot invent a late baseline` |
| 边界配置 | 适用：无 plan mode、soft 缺省、手动 skip、披露关闭 | `test/compatibility.test.js::R-02-008/AC-01 compatibility evidence includes all ten installed and type-checked releases` |
| 副作用 | 适用：分支/索引/stash 不变，稀疏路径保留 | `test/baseline.test.js::R-01-011/AC-01 dirty baseline excludes existing work and preserves HEAD, index, stash and untracked files` |
| 安全 | 适用：未跟踪正文不默认外发、脱敏先于截断、Advisor 零工具 | `test/baseline.test.js::R-01-011/AC-04 withheld and oversized changes are marked incomplete; redaction precedes truncation` |

## 自查清单

- 边界: 无提交、稀疏路径、隐藏索引标记、脏子模块、历史改写均显式处理。
- 异常路径: 基线丢失不回退 HEAD；Advisor 失败不视作批准；并发修改不继承通过。
- 回归影响: 上游 hard 收口、软守则、循环门和工具守卫继续运行；设置卡产物同步。

## 终态与证据

- 实现: 计划批准前硬门、实施基线与私有持久化、按原快照收口评审、配置卡及十版本兼容声明均完成。
- 测试: npm test 372/372；十版本类型与打包安装通过，九版本真实宿主及无 plan mode 测试通过；alpha.1 宿主初始化失败已披露。锚点 101/101，浏览器卡片交互通过，客户端产物同步。
- SOLUTION 对照: SOLUTION.md#实施评审 与产品契约、跨角色旅程及持久化结构一致；中文设计的隐私与回合评审优先级已落实。
- commit: 1be18c455ba0ee17ee30f24958a9a00103ae8044
- review:
  - 目的理解: 保留上游与 soft 缺省；先审计划再由用户批准；以实施前 dirty/untracked 快照覆盖整个实施周期，失败不回退当前 HEAD。
  - 问题与修复: 独立评审发现压缩后历史回归覆盖不足与子会话单独改动后丢失基线的恢复缺陷；补齐回归并递归检查持久子目录。先前简化审核发现隐藏索引标记漏采，已修复。累计审核发现文档中的隐私、模式、持久化与业务旅程旧承诺，均同步修正。
  - 复审结论: 原审核方分别复审通过；完整 ce-code-review 九视角回执 status=complete，run_id=20261202-195943-33fba5a1，无剩余 actionable finding。回执与处置见 tasks/evidence/T-038/review.json、review-followup.txt；累计窗口另经 T-039 复审通过。
