function cell(value) {
  let text = String(value ?? '');
  if (typeof value === 'string' && /^[\s]*[=+@-]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function usageCsv(days, model = '') {
  const rows = [['日期', '模型範圍', '新增輸入', '模型輸出', '其中推理（已包含在輸出）', '快取讀取', '快取建立', '總處理量']];
  for (const day of [...days].sort((a, b) => b.date.localeCompare(a.date))) {
    rows.push([day.date, model || '全部模型', day.inputTokens, day.outputTokens, day.reasoningOutputTokens, day.cacheReadTokens, day.cacheCreationTokens, day.totalTokens]);
  }
  return '\uFEFF' + rows.map(row => row.map(cell).join(',')).join('\r\n');
}
