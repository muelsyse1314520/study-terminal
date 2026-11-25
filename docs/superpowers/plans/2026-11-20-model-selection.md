# 模型选择与推理等级实施计划

目标：按用户确认的“厂商 + API Key → 模型列表 → 推理等级”流程修改 v0.2，交付 v0.2.1 本地产物。保留手填模型和自定义兼容地址，不提交、推送或发布。

设计：主进程向用户选择的单个服务请求 GET /models，密钥不参与跨厂商探测。DeepSeek、OpenAI 提供地址预设；自定义地址保留。填完密钥离开输入框后读取模型，也可手动刷新。切换服务清除草稿密钥和模型列表；旧请求不能覆盖新服务的选择。成功读取后用下拉选择模型，未知或不支持列表时可以手动填写。

推理：优先使用模型列表的 effort.supported_levels；缺少元数据时只对已知模型提供保守档位，未知模型保持服务默认。保存选择并绑定模型、接口和配置版本。DeepSeek 使用 thinking 与 reasoning_effort，其他兼容模型使用 reasoning_effort；默认不发送推理参数。设置页测试和实际问答用同一配置，预览显示推理等级与参数。

- [x] 先写模型发现、凭据隔离、参数映射、旧配置兼容的失败测试。
- [x] 新增 desktop/model-catalog.cjs，扩展 provider.cjs、ai-ipc.cjs、preload.cjs 与 types.ts；后端验证档位，凭据只发给选定端点。
- [x] 改写 ModelSettings.tsx：厂商选择、自动/手动获取模型、筛选后下拉、推理等级、能力测试；处理旧请求、失败和手动输入。
- [x] 在发送预览中显示保存的推理设置；复核改配置后旧预览失效。
- [x] 单元测试与桌面测试：自动加载、保留密钥、换厂商清空、刷新失败、旧配置、推理参数实际发送、重启恢复。
- [x] 更新 README/设计/发布说明、版本 0.2.1；构建本地安装包，验收打包程序，保留 0.2.0。

资料依据：
- https://api-docs.deepseek.com/zh-cn/api/list-models/
- https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/
- https://developers.openai.com/api/reference/resources/models/methods/list
- https://developers.openai.com/api/docs/guides/reasoning?api-mode=chat
