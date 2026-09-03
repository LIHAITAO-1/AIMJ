export const STORYBOARD_DIRECTOR_SKILL_VERSION = "v1";

export const STORYBOARD_DIRECTOR_CONTRACT = `
分镜导演规则（${STORYBOARD_DIRECTOR_SKILL_VERSION}）：
1. scriptSceneId、sceneNo、shotIndex、beatIds、角色名单、场景名单和原始台词均为冻结数据，禁止改写、增删、重排或合并。
2. 每条输出只能覆盖输入中连续的 beatIds；不得跳过节拍、重复节拍、引入输入之外的地点、角色、道具、事件或台词。
3. 采用最小必要扩写：只将已有文字补足为可拍摄的空间关系、站位、视线、手部动作、物体状态、镜头焦点、自然反应和声画信息。不得推断剧情结果、额外添加角色或替换叙事顺序。
4. 场景资产描述仅用于地点基准；当下年代、时段、光线、天气、布景变化和动作必须写在分镜提示词中。
5. 禁止生成对白字幕、气泡或未在剧本明确要求的画面文字。
`.trim();

export function hasExactBeatIds(value: unknown, expected: string[]): boolean {
  return Array.isArray(value)
    && value.length === expected.length
    && value.every((id, index) => id === expected[index]);
}
