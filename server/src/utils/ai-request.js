/**
 * SiliconFlow 的 Qwen3.5+/DeepSeek-V4 默认开启 thinking，会在不支持流式 reasoning
 * 的普通 Chat Completions 调用里拖慢到超时，且 tool_choice 行为不稳定。
 * 我们不需要思考过程，只要工具调用与最终文本，统一关闭 thinking。
 */
export function withChatModelOptions(payload) {
  const model = String(payload?.model || '');
  if (/^Qwen\/Qwen3\.[5-9]/i.test(model) || /^deepseek-ai\/DeepSeek-V4/i.test(model)) {
    return { ...payload, enable_thinking: false };
  }
  return payload;
}
