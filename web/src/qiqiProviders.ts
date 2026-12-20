// Model IDs come from the user's own configuration and are sent verbatim.
export function assistantModels(models: string[]): string[] {
  const values = [...new Set(models.map((model) => model.trim()).filter(Boolean))];
  if (values.length > 40 || values.some((model) => model.length > 200 || /[\r\n]/.test(model)))
    throw new Error('常用模型最多 40 个，每个名称最多 200 字');
  return values;
}
