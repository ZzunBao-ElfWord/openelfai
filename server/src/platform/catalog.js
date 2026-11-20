'use strict';

function computeCost(promptTokens, completionTokens, price) {
  const raw = (promptTokens * price.input_micro_per_1m + completionTokens * price.output_micro_per_1m) / 1_000_000;
  return Math.max(1, Math.round(raw));
}

function computePrice(costMicro, markupBp) {
  return Math.max(1, Math.round(costMicro * markupBp / 1000));
}

// 图片按实际生成张数计费：上游成本价 × 张数，再由 computePrice 叠加加价率。
function computeImageCost(images, price) {
  const count = Number(images) || 0;
  const unit = Number(price && price.image_micro_per_call) || 0;
  return Math.max(1, Math.round(count * unit));
}

function pricePer1m(rows, nowMs) {
  const valid = rows.filter((r) => r.effective_from <= nowMs)
    .sort((a, b) => b.effective_from - a.effective_from);
  return valid[0] || null;
}

module.exports = { computeCost, computePrice, computeImageCost, pricePer1m };
