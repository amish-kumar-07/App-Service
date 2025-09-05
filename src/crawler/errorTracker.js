// src/crawler/errorTracker.js - CLUSTER COMPATIBLE VERSION

/**
 * Error tracking and deduplication utilities
 */

class ErrorTracker {
  constructor() {
    this.logs = [];
    this.seenErrors = new Set();
  }

  /**
   * Add an error log entry with deduplication
   * @param {Object} logEntry - The log entry to add
   */
  addLog(logEntry) {
    if (!logEntry || typeof logEntry !== 'object') {
      return;
    }

    // Ensure required fields
    const normalizedLog = {
      type: logEntry.type || 'unknown',
      message: String(logEntry.message || 'Unknown error').trim(),
      timestamp: logEntry.timestamp || new Date().toISOString(),
      pageUrl: logEntry.pageUrl || 'unknown',
      ...logEntry
    };

    // Skip empty or meaningless messages
    if (!normalizedLog.message || 
        normalizedLog.message === '{}' || 
        normalizedLog.message === 'undefined' ||
        normalizedLog.message === 'null') {
      return;
    }

    // Create composite key for deduplication
    const errorKey = `${normalizedLog.type}:${normalizedLog.message}:${normalizedLog.pageUrl}`;
    
    // Only add if not seen before
    if (!this.seenErrors.has(errorKey)) {
      this.seenErrors.add(errorKey);
      this.logs.push(normalizedLog);
    }
  }

  /**
   * Create error handlers for a page (cluster-compatible)
   * @param {Page} page - Puppeteer page instance
   * @param {string} url - Current page URL
   * @returns {Object} Object containing cleanup function
   */
  createPageErrorHandlers(page, url) {
    const pageErrorHandler = (error) => {
      try {
        // Skip navigation errors as they're handled separately
        if (error.message && (
            error.message.includes('detached') || 
            error.message.includes('Navigation') || 
            error.message.includes('Connection closed')
        )) {
          return;
        }
        
        this.addLog({
          type: 'pageerror',
          message: `${error.name || 'Error'}: ${error.message}`,
          pageUrl: url,
          stack: error.stack || 'No stack trace available'
        });
      } catch (e) {
        // Fallback error logging
        this.addLog({
          type: 'pageerror',
          message: 'Error processing page error: ' + (error?.message || 'Unknown error'),
          pageUrl: url
        });
      }
    };

    const consoleHandler = async (msg) => {
      try {
        if (page && !page.isClosed()) {
          const msgType = msg.type();
          let messageText = '';
          
          try {
            // Get all arguments from the console message
            const args = msg.args();
            const resolvedArgs = [];
            
            for (const arg of args) {
              try {
                // Try to get the JSON value first
                const jsonValue = await arg.jsonValue();
                resolvedArgs.push(JSON.stringify(jsonValue, null, 2));
              } catch {
                try {
                  // If JSON fails, try to evaluate as string representation
                  const stringValue = await page.evaluate(obj => {
                    if (obj instanceof Error) {
                      return `${obj.name}: ${obj.message}\n${obj.stack}`;
                    }
                    if (typeof obj === 'object' && obj !== null) {
                      try {
                        return JSON.stringify(obj, null, 2);
                      } catch {
                        return obj.toString();
                      }
                    }
                    return String(obj);
                  }, arg);
                  resolvedArgs.push(stringValue);
                } catch {
                  // Final fallback
                  const argText = await arg.toString();
                  if (argText === 'JSHandle@error' || argText === 'JSHandle@object') {
                    try {
                      const errorDetails = await page.evaluate(obj => {
                        if (obj && obj.message) {
                          return `${obj.name || 'Error'}: ${obj.message}${obj.stack ? '\n' + obj.stack : ''}`;
                        }
                        return 'Unable to resolve error details';
                      }, arg);
                      resolvedArgs.push(errorDetails);
                    } catch {
                      resolvedArgs.push('Unresolvable object');
                    }
                  } else {
                    resolvedArgs.push(argText);
                  }
                }
              }
            }
            
            messageText = resolvedArgs.join(' ');
          } catch {
            // Final fallback to original text method
            messageText = msg.text();
          }
          
          const log = {
            type: msgType,
            message: messageText,
            pageUrl: url
          };
          
          this.addLog(log);
        }
      } catch (e) {
        // Skip console handler errors but log a simple fallback
        console.log(`Console message processing failed for ${url}`);
      }
    };

    const requestFailedHandler = (request) => {
      try {
        if (page && !page.isClosed()) {
          const failure = request.failure();
          this.addLog({
            type: 'network-error',
            message: `Failed to load: ${request.url()} - ${failure?.errorText || 'Unknown network error'}`,
            pageUrl: url,
            url: request.url(),
            errorText: failure?.errorText || 'Unknown error'
          });
        }
      } catch (e) {
        // Skip handler errors
      }
    };

    const responseHandler = (response) => {
      try {
        if (page && !page.isClosed() && response.status() >= 400) {
          this.addLog({
            type: 'http-error',
            message: `HTTP ${response.status()}: ${response.url()}${response.statusText() ? ' - ' + response.statusText() : ''}`,
            pageUrl: url,
            url: response.url(),
            status: response.status(),
            statusText: response.statusText()
          });
        }
      } catch (e) {
        // Skip handler errors
      }
    };

    // Attach handlers with error protection for cluster pages
    const attachedHandlers = [];
    
    try {
      if (page && !page.isClosed()) {
        page.on('pageerror', pageErrorHandler);
        page.on('console', consoleHandler);
        page.on('requestfailed', requestFailedHandler);
        page.on('response', responseHandler);
        
        attachedHandlers.push(
          { event: 'pageerror', handler: pageErrorHandler },
          { event: 'console', handler: consoleHandler },
          { event: 'requestfailed', handler: requestFailedHandler },
          { event: 'response', handler: responseHandler }
        );
      }
    } catch (attachError) {
      console.warn(`Error attaching handlers for ${url}:`, attachError.message);
    }

    // Return cleanup function that's safe for cluster pages
    return {
      cleanup: () => {
        try {
          if (page && !page.isClosed() && typeof page.removeListener === 'function') {
            // Standard page cleanup
            attachedHandlers.forEach(({ event, handler }) => {
              try {
                page.removeListener(event, handler);
              } catch (removeError) {
                // Ignore individual remove errors
              }
            });
          } else if (page && !page.isClosed() && typeof page.off === 'function') {
            // Alternative cleanup method for cluster pages
            attachedHandlers.forEach(({ event, handler }) => {
              try {
                page.off(event, handler);
              } catch (removeError) {
                // Ignore individual remove errors
              }
            });
          } else if (page && !page.isClosed() && typeof page.removeAllListeners === 'function') {
            // Nuclear option - remove all listeners
            try {
              page.removeAllListeners();
            } catch (removeAllError) {
              // Ignore removeAllListeners errors
            }
          }
        } catch (e) {
          // Completely ignore cleanup errors in cluster context
          // This prevents the "page.removeListener is not a function" error
        }
      }
    };
  }

  /**
   * Get all logs
   * @returns {Array} Array of log entries
   */
  getAllLogs() {
    return [...this.logs];
  }

  /**
   * Get logs filtered by type
   * @param {Array<string>} types - Array of log types to include
   * @returns {Array} Filtered log entries
   */
  getLogsByType(types) {
    return this.logs.filter(log => types.includes(log.type));
  }

  /**
   * Get error count
   * @returns {number} Number of error logs
   */
  getErrorCount() {
    const errorTypes = ['error', 'pageerror', 'network-error', 'http-error', 
                       'javascript-error', 'unhandled-rejection', 'broken-image', 
                       'navigation-error', 'processing-error', 'link-extraction-error',
                       'cluster-task-error'];
    return this.logs.filter(log => errorTypes.includes(log.type)).length;
  }

  /**
   * Clear all logs
   */
  clear() {
    this.logs = [];
    this.seenErrors.clear();
  }
}

module.exports = ErrorTracker;