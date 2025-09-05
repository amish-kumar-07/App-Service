// src/reports/markdownReport.js

/**
 * Clean Markdown report generation with error categorization and deduplication
 * Simplified: only includes error, pageerror, javascript-error, and warning.
 */

/**
 * Generate a comprehensive markdown report from crawl results
 * @param {string} baseUrl - The base URL that was crawled
 * @param {Array} results - Array of page results from the crawl
 * @returns {string} Formatted markdown report
 */
const generateMarkdownReport = (baseUrl, results) => {
  if (!results || !Array.isArray(results)) {
    return `# Crawl Report\n\n**Error:** Invalid results provided\n**Base URL:** ${baseUrl}\n**Timestamp:** ${new Date().toISOString()}`;
  }

  const allLogs = results.flatMap(r => r.logs || []);

  // ✅ Only include selected error categories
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

  // Remove duplicate error logs using Set with a composite key
  const uniqueErrorLogs = [];
  const seenErrors = new Set();
  
  errorLogs.forEach(log => {
    const errorKey = `${log.type}:${log.message}:${log.pageUrl || ''}`;
    if (!seenErrors.has(errorKey)) {
      seenErrors.add(errorKey);
      uniqueErrorLogs.push(log);
    }
  });

  const successfulPages = results.filter(r => r.status === 'success').length;
  const partialSuccessPages = results.filter(r => r.status === 'partial-success').length;
  const failedPages = results.length - successfulPages - partialSuccessPages;

  const successfulResults = results.filter(r => r.status === 'success' && r.loadTime);
  const averageLoadTime = successfulResults.length > 0 
    ? Math.round(successfulResults.reduce((sum, r) => sum + r.loadTime, 0) / successfulResults.length)
    : 0;

  let reportContent = buildReportHeader(
    baseUrl,
    results.length,
    successfulPages,
    partialSuccessPages,
    failedPages,
    uniqueErrorLogs.length,
    averageLoadTime
  );
  
  if (uniqueErrorLogs.length > 0) {
    reportContent += generateErrorAnalysis(uniqueErrorLogs);
  } else {
    reportContent += `## Error Analysis\n\nNo errors found - All pages loaded successfully without issues.\n\n`;
  }
  
  reportContent += generatePageDetails(results);

  return reportContent;
};

/**
 * Build the report header section
 */
const buildReportHeader = (baseUrl, totalPages, successfulPages, partialSuccessPages, failedPages, errorCount, averageLoadTime) => {
  let header = `# Web Crawl Report\n\n`;
  header += `**Base URL:** ${baseUrl}\n`;
  header += `**Timestamp:** ${new Date().toISOString()}\n`;
  header += `**Total Pages:** ${totalPages}\n`;
  header += `**Successful:** ${successfulPages}\n`;
  
  if (partialSuccessPages > 0) {
    header += `**Partial Success:** ${partialSuccessPages}\n`;
  }
  
  if (failedPages > 0) {
    header += `**Failed:** ${failedPages}\n`;
  }
  
  header += `**Unique Errors Found:** ${errorCount}\n`;
  
  if (averageLoadTime > 0) {
    header += `**Average Load Time:** ${averageLoadTime}ms (successful pages only)\n`;
  }
  
  header += `\n`;
  return header;
};

/**
 * Generate detailed error analysis section
 */
const generateErrorAnalysis = (uniqueErrorLogs) => {
  let errorSection = `## Error Details\n\n`;

  const errorsByType = {};
  uniqueErrorLogs.forEach(log => {
    const type = log.type;
    if (!errorsByType[type]) {
      errorsByType[type] = [];
    }
    errorsByType[type].push(log);
  });

  // ✅ Priority only for the four kept error types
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
    
    errors.slice(0, 10).forEach((log, i) => {
      errorSection += `**${i + 1}.** ${log.message}\n`;
      if (log.pageUrl) errorSection += `   - Page: ${log.pageUrl}\n`;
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

    if (errors.length > 10) {
      errorSection += `*... and ${errors.length - 10} more ${errorType} errors*\n\n`;
    }
  });

  return errorSection;
};

/**
 * Generate simplified page details (URL + status only)
 */
const generatePageDetails = (results) => {
  let pageSection = `## Page Details\n\n`;

  const resultsByDepth = {};
  results.forEach(result => {
    const depth = result.depth || 0;
    if (!resultsByDepth[depth]) {
      resultsByDepth[depth] = [];
    }
    resultsByDepth[depth].push(result);
  });

  const sortedDepths = Object.keys(resultsByDepth).sort((a, b) => parseInt(a) - parseInt(b));

  sortedDepths.forEach(depth => {
    const depthResults = resultsByDepth[depth];
    pageSection += `### Depth ${depth} - ${depthResults.length} pages\n\n`;

    depthResults.forEach((result, i) => {
      const status = result.status === 'success' ? 'SUCCESS' :
                    result.status === 'partial-success' ? 'PARTIAL' : 'FAILED';
      
      // ✅ Only show URL + status
      pageSection += `**${i + 1}. ${result.url}**\n`;
      pageSection += `   - Status: ${status}\n\n`;
    });
  });

  return pageSection;
};

/**
 * Generate a simple text summary for quick overview
 */
const generateSimpleSummary = (baseUrl, results) => {
  if (!results || !Array.isArray(results)) {
    return `Error generating summary for ${baseUrl}: Invalid results data`;
  }

  const totalErrorCount = results.reduce((sum, result) => sum + (result.errorCount || 0), 0);
  const successfulPages = results.filter(r => r.status === 'success').length;
  const failedPages = results.filter(r => r.status === 'failed').length;
  
  return `Crawled ${results.length} pages from ${baseUrl}. ` +
         `${successfulPages} successful, ${failedPages} failed, ${totalErrorCount} total errors found.`;
};

module.exports = {
  generateMarkdownReport,
  generateSimpleSummary,
  generateErrorAnalysis,
  generatePageDetails
};
