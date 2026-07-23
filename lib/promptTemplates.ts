export const CHARACTER_FULL_BODY_PROMPT = `
full body front-facing character portrait, long shot, entire body visible from head to toe,
single character only, centered composition, plain clean studio background, no environment,
square composition, aspect ratio 1:1,
clear face and eyes, detailed clothing and accessories, clean silhouette, high detail,
cinematic lighting, high quality illustration, no text, no watermark, no logo
`.trim();

export const SCENE_IMAGE_PROMPT = `
wide cinematic environment shot, empty clean scene, absolutely no people or characters,
rich depth, atmosphere and lighting, detailed foreground and background,
square composition, aspect ratio 1:1,
clean composition, high detail, no text, no watermark
`.trim();

export const STORYBOARD_PROMPT_RULES = `
为每个镜头输出：
1) scriptLine: 对应剧本中的一句或一小段原文
2) cameraNote: 具体运镜（如：推近、拉远、摇镜、跟拍、俯拍、特写等）
3) durationSec: 4-6秒整数（默认5秒）
4) sceneName: 使用已提供场景名称之一
5) characterNames: 使用已提供角色名称列表（可空）
6) shotType、angle、movement、lens 必须使用中文，不要返回英文镜头术语
`.trim();
