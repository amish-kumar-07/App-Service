// src/utils/logger.js - Logging utilities

/**
 * Normalize URL by removing trailing slashes and fragments
 * @param {string} url - URL to normalize
 * @returns {string} Normalized URL
 */
const normalizeUrl = (url) => {
  if (!url || typeof url !== 'string') {
    throw new Error('URL must be a non-empty string');
  }
  
  try {
    const urlObj = new URL(url.trim());
    
    // Remove trailing slash from pathname (except for root)
    let pathname = urlObj.pathname;
    if (pathname.length > 1 && pathname.endsWith('/')) {
      pathname = pathname.slice(0, -1);
    }
    
    // Construct normalized URL (without fragment)
    const normalized = urlObj.origin + pathname + urlObj.search;
    return normalized;
  } catch (error) {
    throw new Error(`Invalid URL: ${url} - ${error.message}`);
  }
};

/**
 * Log message with context and timestamp
 * @param {string} url - URL context for the log message
 * @param {string} message - Log message
 * @param {string} level - Log level (info, warn, error)
 */
const logWithContext = (url, message, level = 'info') => {
  if (!message) return;
  
  const timestamp = new Date().toISOString();
  const context = url ? `[${url}]` : '[NO_URL]';
  const levelUpper = level.toUpperCase();
  
  // Use appropriate console method based on level
  switch (level.toLowerCase()) {
    case 'error':
      console.error(`[${timestamp}] ${levelUpper} ${context} ${message}`);
      break;
    case 'warn':
    case 'warning':
      console.warn(`[${timestamp}] ${levelUpper} ${context} ${message}`);
      break;
    default:
      console.log(`[${timestamp}] ${levelUpper} ${context} ${message}`);
  }
};

/**
 * Log crawling progress
 * @param {number} current - Current page number
 * @param {number} total - Total pages to crawl
 * @param {string} url - Current URL being processed
 * @param {number} depth - Current crawl depth
 */
const logProgress = (current, total, url, depth = 0) => {
  if (!current || !total) return;
  
  const percentage = Math.round((current / total) * 100);
  const displayUrl = url ? url.substring(0, 80) : 'unknown';
  
  console.log(`Progress: ${current}/${total} (${percentage}%) - Depth ${depth} - ${displayUrl}`);
};

/**
 * Log error with structured format
 * @param {string} context - Context where error occurred
 * @param {Error|string} error - Error object or message
 * @param {Object} metadata - Additional metadata
 */
const logError = (context, error, metadata = {}) => {
  const timestamp = new Date().toISOString();
  const errorMessage = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;
  
  console.error(`[${timestamp}] ERROR [${context}] ${errorMessage}`);
  
  if (stack && process.env.NODE_ENV === 'development') {
    console.error('Stack trace:', stack);
  }
  
  if (metadata && Object.keys(metadata).length > 0) {
    console.error('Metadata:', JSON.stringify(metadata, null, 2));
  }
};

/**
 * Log memory usage information
 */
const logMemoryUsage = () => {
  try {
    const memUsage = process.memoryUsage();
    const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
    const rssUsedMB = Math.round(memUsage.rss / 1024 / 1024);
    const externalMB = Math.round(memUsage.external / 1024 / 1024);
    
    console.log(`Memory Usage - Heap: ${heapUsedMB}MB, RSS: ${rssUsedMB}MB, External: ${externalMB}MB`);
    
    return { heapUsedMB, rssUsedMB, externalMB };
  } catch (error) {
    console.warn('Failed to get memory usage:', error.message);
    return null;
  }
};

/**
 * Create a timer for performance logging
 * @param {string} label - Timer label
 * @returns {Function} Function to end the timer
 */
const createTimer = (label) => {
  const startTime = Date.now();
  
  return () => {
    const duration = Date.now() - startTime;
    console.log(`Timer [${label}]: ${duration}ms`);
    return duration;
  };
};

/**
 * Throttle logging to prevent spam
 * @param {Function} logFunction - Function to throttle
 * @param {number} intervalMs - Minimum interval between calls
 * @returns {Function} Throttled function
 */
const throttleLog = (logFunction, intervalMs = 5000) => {
  let lastCall = 0;
  
  return (...args) => {
    const now = Date.now();
    if (now - lastCall >= intervalMs) {
      lastCall = now;
      return logFunction(...args);
    }
  };
};

module.exports = {
  normalizeUrl,
  logWithContext,
  logProgress,
  logError,
  logMemoryUsage,
  createTimer,
  throttleLog
};