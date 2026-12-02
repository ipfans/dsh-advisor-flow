---
doc-type: task
id: T-039
created: 2026-12-03
mutation: lifecycle
---

# T-039 累计审计：工作系统演进与实施评审

类型: 累计审计
状态: completed

## 背景与目标

- 触发: 自 T-037 登记提交 9176737 起，窗口语义行 2299 超过阈值 300。
- 范围: 9176737 之后全部历史提交至 1be18c4，包含 T-036 关闭、工作系统 v6 至 v11 与 T-038。
- 目的: 独立核对累计改动的 Standards 与 Spec 两轴，裁决单次审核看不到的文档、工具、实现漂移。

## 差距评估

- T-038 有独立九视角代码评审；累计窗口还包含规范工具与历史关闭证据。
- 隐私、软模式、持久化 schema 与跨角色旅程的旧描述需与授权设计同步。

## 收敛方案

- 独立子代理只读审计整个窗口，关键断言对照连接代码、测试、任务证据与成文规范。
- 实现者修正文档后由同一审核方复审；历史终态文书不回改，历史工具残余记档。
- 审计报告见 tasks/evidence/T-039/cumulative-audit.txt；本次只更新活文档与证据，不修改托管工具。

## 测试计划

- 沿用 T-038 的 372 项行为测试与十版本证据；额外执行 lint 自测、doctor、report。
- 审核涵盖所有窗口提交，旧 T-ID 不因编号小于复位点而遗漏。

## 验证矩阵

| 维度 | 适用性/理由 | 可执行证据 |
| --- | --- | --- |
| 成功 | 适用：文档与真实控制流一致 | `test/implementation-review.test.js::R-01-010/AC-01 R-01-010/AC-02 plan review denies revise/blocked/failure before host approval and proceed preserves approval` |
| 异常 | 适用：历史丢失不能产生晚基线 | `test/implementation-review.test.js::R-01-011/AC-03 capture failure blocks completion and manual retry cannot invent a late baseline` |
| 边界配置 | 适用：十版本证据完整且不掩盖失败 | `test/compatibility.test.js::R-02-008/AC-01 compatibility evidence includes all ten installed and type-checked releases` |
| 副作用 | 适用：审计只改文书；快照不改用户 Git 状态 | `test/baseline.test.js::R-01-011/AC-01 dirty baseline excludes existing work and preserves HEAD, index, stash and untracked files` |

## 自查清单

- 边界: 窗口含所有历史提交；系统托管文件仅免语义行计数，不免审核。
- 异常路径: 阻塞发现修复后原审核方复审；未修改历史终态任务或重写提交。
- 回归影响: 没有新增产品行为；文书按中文设计与实际代码收敛。

## 终态与证据

- 实现: 完成整个累计窗口的独立双轴审核，修复授权范围内的活文档漂移。
- 测试: lint --self-test、--doctor、--report 通过；T-038 套件 372/372、锚点 101/101；最终发布继续执行仓库 pre-push 门禁。
- SOLUTION 对照: 模式、命令、配置、隐私例外、私有持久化与计划批准旅程均与实现一致，无剩余阻塞差异。
- commit: 1be18c455ba0ee17ee30f24958a9a00103ae8044
- review:
  - 目的理解: 复核自 9176737 起的跨改动契约；保留上游、soft 缺省与用户批准，基线冻结真实实施前状态。
  - 问题与修复: 修正隐私与模式旧承诺、产品命令配置表、持久化 schema、旅程和决策定位；五组文档问题均由原审核方复审通过。历史短 hash 同步缺陷 H1 与按 T-ID 计数限制 H2 仅记档，不扩大产品任务。
  - 复审结论: /root/simplify_review 独立累计双轴审计 PASS，无剩余 blocking finding；完整报告记录检查范围、复现与限制。

## 历史审计更正与残余

- 窗口内缺 T-ID/review 行的历史规范提交已纳入独立审核；未伪称修复其原始元数据。T-036 终态证据可达且结构完整，无需更改。
- H1（中）：tools/agentmap_rewrite_fix.py 的全长与 12 位键造成 7 位引用匹配歧义，已用临时 Git 仓库复现。本次不改写历史，故不阻塞交付；托管工具后续需独立修复。
- H2（低）：tools/agentmap_lint.py 按任务编号而非关闭提交统计窗口任务，可能漏计较旧编号晚关闭的任务。本次语义行触发有效，审核明确包含这些提交。
- 外部限制: alpha.1 发布宿主初始化失败；实时模型、完整 CLI/native 与宿主浏览器集成未验证，详见 COMPATIBILITY.md。
