// src/reports/markdownReport.js

/**
 * Generate markdown reports for single page processing results
 * Simplified for the new shared browser, single-page architecture
 */

/**
 * Generate a comprehensive markdown report from single page results
 * @param {string} baseUrl - The URL that was processed
 * @param {Array} results - Array containing single page result
 * @returns {string} Formatted markdown report
 */
const generateMarkdownReport = (baseUrl, results) => {
  if (!results || !Array.isArray(results)) {
    return `# Web Crawl Report\n\n**Error:** Invalid results provided\n**Base URL:** ${baseUrl}\n**Timestamp:** ${new Date().toISOString()}`;
  }

  // Single page processing should only have one result
  const result = results[0];
  if (!result) {
    return `# Web Crawl Report\n\n**Error:** No results provided\n**Base URL:** ${baseUrl}\n**Timestamp:** ${new Date().toISOString()}`;
  }

  const allLogs = result.logs || [];

  // Filter for only specified error types
  const errorLogs = allLogs.filter(log =>
    [
      'error',
      'pageerror',
      'javascript-error'
    ].includes(log.type) &&
    typeof log.message === 'string' &&
    log.message.trim() !== '' &&
    log.message.trim() !== '{}'
  );

  // Remove duplicate error logs
  const uniqueErrorLogs = [];
  const seenErrors = new Set();
  
  errorLogs.forEach(log => {
    const errorKey = `${log.type}:${log.message}`;
    if (!seenErrors.has(errorKey)) {
      seenErrors.add(errorKey);
      uniqueErrorLogs.push(log);
    }
  });

  let reportContent = buildWebCrawlReportHeader(baseUrl, result, uniqueErrorLogs.length);
  
  if (uniqueErrorLogs.length > 0) {
    reportContent += generateErrorAnalysisSection(uniqueErrorLogs);
  } else {
    reportContent += `## Error Analysis\n\nNo errors found - All pages loaded successfully without issues.\n\n`;
  }
  
  reportContent += generatePageDetailsSection(result);

  return reportContent;
};

/**
 * Build the report header with specified structure
 */
const buildWebCrawlReportHeader = (baseUrl, result, errorCount) => {
  let header = `# Web Crawl Report\n`;
  header += `**Base URL:** ${baseUrl}\n`;
  header += `**Timestamp:** ${result.timestamp || new Date().toISOString()}\n`;
  header += `**Total Pages:** 1\n`;
  
  // Determine status counts
  const status = result.status;
  let successful = 0;
  let partialSuccess = 0;
  let failed = 0;
  
  if (status === 'success') {
    successful = 1;
  } else if (status === 'partial-success') {
    partialSuccess = 1;
  } else {
    failed = 1;
  }
  
  header += `**Successful:** ${successful}\n`;
  header += `**Partial Success:** ${partialSuccess}\n`;
  header += `**Unique Errors Found:** ${errorCount}\n\n`;
  
  return header;
};

/**
 * Generate error analysis section
 */
const generateErrorAnalysisSection = (uniqueErrorLogs) => {
  let errorSection = `## Error Analysis\n\n`;

  const errorsByType = {};
  uniqueErrorLogs.forEach(log => {
    const type = log.type;
    if (!errorsByType[type]) {
      errorsByType[type] = [];
    }
    errorsByType[type].push(log);
  });

  // Priority order for error types
  const errorTypePriority = {
    'pageerror': 1,
    'javascript-error': 2,
    'error': 3
  };

  const sortedErrorTypes = Object.keys(errorsByType).sort((a, b) => {
    const priorityA = errorTypePriority[a] || 99;
    const priorityB = errorTypePriority[b] || 99;
    if (priorityA !== priorityB) return priorityA - priorityB;
    return errorsByType[b].length - errorsByType[a].length;
  });

  sortedErrorTypes.forEach(errorType => {
    const errors = errorsByType[errorType];
    const typeTitle = errorType.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
    
    errorSection += `### ${typeTitle} (${errors.length})\n\n`;
    
    errors.forEach((log, i) => {
      errorSection += `**${i + 1}.** ${log.message}\n`;
      if (log.timestamp) errorSection += `   - Time: ${log.timestamp}\n`;
      if (log.status) errorSection += `   - HTTP Status: ${log.status}\n`;
      if (log.errorText) errorSection += `   - Details: ${log.errorText}\n`;
      if (log.url && log.url !== log.pageUrl) errorSection += `   - Resource URL: ${log.url}\n`;
      if (log.stack) {
        const stackLines = log.stack.split('\n').slice(0, 3).join('\n');
        errorSection += `   - Stack Trace:\n   \`\`\`\n   ${stackLines}\n   \`\`\`\n`;
      }
      errorSection += `\n`;
    });
  });

  return errorSection;
};

/**
 * Generate page details section with specified structure
 */
const generatePageDetailsSection = (result) => {
  let pageSection = `## Page Details\n\n`;
  pageSection += `### Depth 0 - 1 pages\n\n`;
  
  const url = result.url || result.originalUrl || 'Unknown URL';
  const status = result.status;
  
  let statusText = 'FAILURE';
  if (status === 'success') {
    statusText = 'SUCCESS';
  } else if (status === 'partial-success') {
    statusText = 'PARTIAL';
  }
  
  pageSection += `**1. ${url}**\n`;
  pageSection += `   - Status: ${statusText}\n\n`;

  return pageSection;
};

/**
 * Generate a simple text summary for single page processing
 */
const generateSimpleSummary = (baseUrl, results) => {
  if (!results || !Array.isArray(results) || results.length === 0) {
    return `Error processing ${baseUrl}: No results data`;
  }

  const result = results[0];
  const errorCount = result.errorCount || 0;
  const status = result.status || 'unknown';
  const loadTime = result.loadTime || 0;
  
  return `Processed ${baseUrl} - Status: ${status}, Load time: ${loadTime}ms, Errors: ${errorCount}`;
};

module.exports = {
  generateMarkdownReport,
  generateSimpleSummary,
  generateErrorAnalysisSection,
  generatePageDetailsSection
};