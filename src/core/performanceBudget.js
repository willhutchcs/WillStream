'use strict';

const DEFAULT_BUDGET = {
  maxTotalWorkingSetMB: 2200,
  maxRendererWorkingSetMB: 900,
  maxMainWorkingSetMB: 500,
  maxStreamSlots: 4,
};

function summarizeProcessMetrics(metrics = []) {
  const processes = [];
  for (const metric of Array.isArray(metrics) ? metrics : []) {
    const pid = Number(metric?.pid) || 0;
    const type = String(metric?.type || 'Unknown');
    const memory = metric?.memory || {};
    const workingSetKB = Number(memory.workingSetSize) || 0;
    const cpu = metric?.cpu || {};
    processes.push({
      pid,
      type,
      name: String(metric?.name || type),
      workingSetMB: Math.round((workingSetKB / 1024) * 10) / 10,
      cpuPercent: Math.round((Number(cpu.percentCPUUsage) || 0) * 10) / 10,
    });
  }
  const totals = {
    processCount: processes.length,
    workingSetMB: Math.round(processes.reduce((sum, p) => sum + p.workingSetMB, 0) * 10) / 10,
    cpuPercent: Math.round(processes.reduce((sum, p) => sum + p.cpuPercent, 0) * 10) / 10,
    rendererWorkingSetMB: Math.round(
      processes.filter((p) => /renderer|tab/i.test(p.type)).reduce((sum, p) => sum + p.workingSetMB, 0) * 10
    ) / 10,
    mainWorkingSetMB: Math.round(
      processes.filter((p) => /browser|main/i.test(p.type)).reduce((sum, p) => sum + p.workingSetMB, 0) * 10
    ) / 10,
  };
  return { totals, processes };
}

function evaluatePerformanceBudget(summary, { slotsCount = 0, budget = DEFAULT_BUDGET } = {}) {
  const effective = { ...DEFAULT_BUDGET, ...(budget || {}) };
  const violations = [];
  const totals = summary?.totals || {};
  if (totals.workingSetMB > effective.maxTotalWorkingSetMB) {
    violations.push(`total RAM ${totals.workingSetMB}MB > ${effective.maxTotalWorkingSetMB}MB`);
  }
  if (totals.rendererWorkingSetMB > effective.maxRendererWorkingSetMB) {
    violations.push(`renderer RAM ${totals.rendererWorkingSetMB}MB > ${effective.maxRendererWorkingSetMB}MB`);
  }
  if (totals.mainWorkingSetMB > effective.maxMainWorkingSetMB) {
    violations.push(`main RAM ${totals.mainWorkingSetMB}MB > ${effective.maxMainWorkingSetMB}MB`);
  }
  if (Number(slotsCount) > effective.maxStreamSlots) {
    violations.push(`stream slots ${slotsCount} > ${effective.maxStreamSlots}`);
  }
  return {
    withinBudget: violations.length === 0,
    violations,
    budget: effective,
  };
}

module.exports = {
  DEFAULT_BUDGET,
  summarizeProcessMetrics,
  evaluatePerformanceBudget,
};
