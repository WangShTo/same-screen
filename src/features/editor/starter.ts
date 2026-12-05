import type { Lang } from './languages'

/**
 * 默认初始内容。
 *
 * 只在**创建房间**的客户端上种一次（见 `useSeedStarter`）：
 * - `code` 模式种 Java 骨架；
 * - `doc` 模式种极简 Markdown 提纲；
 * - `board` 模式不塞任何代码，保持画板空白。
 */
export const STARTER: Record<Lang, string> = {
  java: `public class Main {
    public static void main(String[] args) {
        // 在这里写代码，对面能实时看到
        System.out.println("hello, same-screen");
    }
}
`,
  python: `def solve(nums):
    # 在这里写代码，对面能实时看到
    return sorted(nums)


print(solve([3, 1, 2]))
`,
  javascript: `function solve(nums) {
  // 在这里写代码，对面能实时看到
  return [...nums].sort((a, b) => a - b)
}

console.log(solve([3, 1, 2]))
`,
  markdown: `# 讨论主题

- 要点 1：在这里写下思路、提纲或题目
- 要点 2：切到「预览」或宽屏「分屏」实时对照看
`,
  plain: '',
}
