const { logWithContext } = require('../utils/logger');
const ErrorTracker = require('./errorTracker');

/**
 * Process a single page - simplified for shared browser architecture
 * No link extraction, no crawling logic, just single page processing
 */
const processSinglePage = async (page, url, projectId) => {
  if (!page || !url || !projectId) {
    throw new Error('Page, URL, and projectId are required');
  }

  const errorTracker = new ErrorTracker();
  const startTime = Date.now();
  let handlers = null;

  try {
    // Check if page is already closed
    if (page.isClosed()) {
      throw new Error('Page is already closed');
    }

    // Basic page configuration
    try {
      page.setDefaultTimeout(25000);
      page.setDefaultNavigationTimeout(25000);
      await page.setViewport({ width: 1280, height: 720 });

      // Set user agent
      try {
        const browserVersion = await page.browser().version();
        await page.setUserAgent(`Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ${browserVersion} Safari/537.36`);
      } catch (uaError) {
        console.warn(`[${projectId}] Failed to set user agent: ${uaError.message}`);
        await page.setUserAgent('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36');
      }
    } catch (configError) {
      console.warn(`[${projectId}] Page configuration warning: ${configError.message}`);
    }

    // Setup error handlers for this specific page
    try {
      handlers = errorTracker.createPageErrorHandlers(page, url);
    } catch (handlerError) {
      console.warn(`[${projectId}] Error handler setup failed: ${handlerError.message}`);
    }

    logWithContext(`project:${projectId}`, `Processing single page: ${url}`);

    let navigationSuccessful = false;
    let finalUrl = url;

    try {
      const response = await page.goto(url, { 
        waitUntil: 'domcontentloaded',
        timeout: 25000
      });

      if (!response) {
        throw new Error('Navigation failed - no response received');
      }

      const status = response.status();
      if (status >= 400) {
        throw new Error(`HTTP ${status}: ${response.statusText() || 'Unknown error'}`);
      }

      if (page.isClosed()) {
        throw new Error('Page closed during navigation');
      }

      finalUrl = page.url();
      if (finalUrl !== url) {
        logWithContext(`project:${projectId}`, `Redirected to: ${finalUrl}`);
      }

      navigationSuccessful = true;
      logWithContext(`project:${projectId}`, `Navigation successful`);

    } catch (navError) {
      logWithContext(`project:${projectId}`, `Navigation failed: ${navError.message}`, 'error');
      
      errorTracker.addLog({
        type: 'navigation-error',
        message: `Navigation failed: ${navError.message}`,
        timestamp: new Date().toISOString(),
        pageUrl: url,
        stack: navError.stack
      });
    }

    // Extract basic page information if navigation was successful
    let pageTitle = '';
    let pageDescription = '';
    let pageContent = '';
    
    if (navigationSuccessful && !page.isClosed()) {
      try {
        // Wait for page to stabilize
        await new Promise(resolve => setTimeout(resolve, 2000));

        // Extract basic page information
        const pageInfo = await page.evaluate(() => {
          try {
            const title = document.title || '';
            
            // Get meta description
            const descMeta = document.querySelector('meta[name="description"]') ||
                           document.querySelector('meta[property="og:description"]');
            const description = descMeta ? descMeta.getAttribute('content') || '' : '';
            
            // Get first paragraph or heading text as basic content sample
            let content = '';
            const firstH1 = document.querySelector('h1');
            const firstP = document.querySelector('p');
            
            if (firstH1 && firstH1.textContent) {
              content += firstH1.textContent.trim() + '\n';
            }
            if (firstP && firstP.textContent) {
              content += firstP.textContent.trim();
            }
            
            // Limit content length
            if (content.length > 500) {
              content = content.substring(0, 500) + '...';
            }
            
            return {
              title: title.trim(),
              description: description.trim(),
              content: content.trim()
            };
          } catch (error) {
            console.error('Error extracting page info:', error.message);
            return {
              title: '',
              description: '',
              content: ''
            };
          }
        });

        pageTitle = pageInfo.title;
        pageDescription = pageInfo.description;
        pageContent = pageInfo.content;

        logWithContext(`project:${projectId}`, `Extracted page info: title="${pageTitle}", description length=${pageDescription.length}`);

      } catch (extractError) {
        logWithContext(`project:${projectId}`, `Error extracting page info: ${extractError.message}`, 'error');
        
        errorTracker.addLog({
          type: 'extraction-error',
          message: `Failed to extract page information: ${extractError.message}`,
          pageUrl: url,
          timestamp: new Date().toISOString(),
          stack: extractError.stack
        });
      }
    }

    const errorCount = errorTracker.getErrorCount();
    const loadTime = Date.now() - startTime;
    const status = navigationSuccessful && errorCount === 0 ? 'success' : 
                   navigationSuccessful ? 'partial-success' : 'failed';

    const result = {
      url: finalUrl,
      originalUrl: url,
      status,
      errorCount,
      logs: errorTracker.getAllLogs(),
      loadTime,
      navigationSuccessful,
      pageTitle,
      pageDescription,
      pageContent,
      timestamp: new Date().toISOString(),
      projectId
    };

    logWithContext(`project:${projectId}`, `Page processing completed: ${status} (${loadTime}ms, ${errorCount} errors)`);
    
    return result;

  } catch (criticalError) {
    logWithContext(`project:${projectId}`, `Critical error: ${criticalError.message}`, 'error');

    let errorMessage = criticalError.message;
    if (criticalError.message.includes('timeout')) {
      errorMessage = `Page load timeout (25s exceeded)`;
    } else if (criticalError.message.includes('net::ERR_')) {
      errorMessage = `Network error: ${criticalError.message}`;
    } else if (criticalError.message.includes('Page crashed')) {
      errorMessage = 'Browser page crashed - possibly due to resource constraints';
    }

    errorTracker.addLog({
      type: 'critical-error',
      message: `Critical processing error: ${errorMessage}`,
      pageUrl: url,
      timestamp: new Date().toISOString(),
      stack: criticalError.stack
    });

    return {
      url,
      status: 'failed',
      errorCount: 1,
      logs: errorTracker.getAllLogs(),
      error: errorMessage,
      loadTime: Date.now() - startTime,
      navigationSuccessful: false,
      pageTitle: '',
      pageDescription: '',
      pageContent: '',
      timestamp: new Date().toISOString(),
      projectId
    };
  } finally {
    // Cleanup handlers
    if (handlers && typeof handlers.cleanup === 'function') {
      try {
        handlers.cleanup();
      } catch (cleanupError) {
        console.warn(`[${projectId}] Handler cleanup warning: ${cleanupError.message}`);
      }
    }
  }
};

// Legacy compatibility - processSinglePageTask for any remaining cluster references
const processSinglePageTask = async ({ page, data }) => {
  if (data && data.test) {
    return { status: 'test', message: 'Browser connectivity test successful' };
  }

  const { url, projectId } = data || {};
  
  if (!url || !projectId) {
    return {
      url: url || 'unknown',
      status: 'failed',
      errorCount: 1,
      logs: [{
        type: 'validation-error',
        message: 'URL and projectId are required',
        timestamp: new Date().toISOString(),
        pageUrl: url || 'unknown'
      }],
      navigationSuccessful: false
    };
  }

  return await processSinglePage(page, url, projectId);
};

module.exports = {
  processSinglePage,
  processSinglePageTask
};