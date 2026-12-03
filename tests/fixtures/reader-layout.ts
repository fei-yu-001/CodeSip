// Synthetic content only: no imported notes or account data.
export const longExplanation =
  '这里是一段需要完整读完的中文说明，用于核对宽表格在手机和大字号下能够自然换行，文字不能穿过边框覆盖相邻单元格。';
export const longToken =
  'reader_workspace/very_long_unbroken_document_identifier_with_multiple_sections_and_a_detailed_filename.md';
export const readingFixture = `# 阅读排版验收

先读清楚，再记下来。这里检查 **重点**、行内代码和表格，原文始终保持只读。

## 对照表格

| 项目 | 说明 | 路径与标记 | 示例 | 结论 |
| :--- | :--- | :--- | :---: | ---: |
| 长文本 | ${longExplanation} | \`${longToken}\` | 第一行<br>第二行 | 12345 |
| 连续链接 | ${longExplanation} | [${longToken}](https://example.com/${longToken}) | **重点** | 42 |
| 完整内容 | 表格应支持横向滚动；短内容保持紧凑，长段落换行。 | \`<CR><LF>\` | 无遮挡 | 100 |

## 合并单元格

<table>
<caption>保留原有行列关系</caption>
<thead><tr><th colspan="2">分组</th><th>说明</th></tr></thead>
<tbody><tr><td rowspan="2">共同项</td><td>甲</td><td>第一条</td></tr>
<tr><td>乙</td><td>第二条</td></tr></tbody>
</table>

## 紧凑折叠块

<details>
<summary>展开解题过程</summary>
### 折叠中的标题
**重要结论** 与 [全文引用][reference]。
| 内容 | 数值 |
| --- | ---: |
| 已排版 | 12 |
<details>
<summary>嵌套说明</summary>
#### 更深一层
段落和 ==高亮==。
</details>
</details>
## 折叠之后

源代码示例仍然是代码：

\`\`\`html
<details>
<summary>不要执行的示例</summary>
**保留标记**
</details>
\`\`\`

技术记号 <CR><LF> 保留原样。

<script>globalThis.readerUnsafe=true</script>
<style>body{display:none}</style>
<iframe src="https://outside.invalid"></iframe>

[reference]: https://example.com/reference
`;
