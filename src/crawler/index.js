const puppeteer = require('puppeteer');
const { processSinglePage } = require('./pageHandler');
const { logWithContext, logError } = require('../utils/logger');

/**
 * Shared Browser Manager - One browser for all users with concurrent processing
 * Each projectId gets its own tab processed in parallel
 */
class SharedBrowserManager {
  constructor() {
    this.browser = null;
    this.activeTabs = new Map(); // projectId -> page instance
    this.isInitializing = false;
    this.initPromise = null;
    this.activeRequests = new Set(); // Track active processing requests
  }

  /**
   * Initialize the shared browser instance
   */
  async initializeBrowser() {
    if (this.browser && !this.browser.disconnected) {
      return this.browser;
    }

    if (this.isInitializing) {
      return this.initPromise;
    }

    this.isInitializing = true;
    
    try {
      console.log('Initializing shared browser for Azure Basic Plan...');
      
      // Optimized Chrome args for Azure Basic Plan
      const chromeArgs = [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-first-run',
        '--no-zygote',
        '--single-process',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-features=TranslateUI,VizDisplayCompositor',
        '--disable-extensions',
        '--disable-default-apps',
        '--disable-plugins',
        '--disable-background-networking',
        '--disable-crash-reporter',
        '--disable-logging',
        '--log-level=3',
        '--no-default-browser-check',
        '--ignore-certificate-errors',
        '--ignore-ssl-errors',
        '--disable-web-security',
        '--memory-pressure-off',
        '--max_old_space_size=512',
        '--disable-background-mode',
        '--disable-hang-monitor'
      ];

      this.initPromise = puppeteer.launch({
        headless: true,
        args: chromeArgs,
        timeout: 30000,
        ignoreDefaultArgs: ['--enable-automation'],
        executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome-stable'
      });

      this.browser = await this.initPromise;
      
      console.log('Shared browser initialized successfully');
      console.log(`Browser version: ${await this.browser.version()}`);

      // Handle browser disconnect
      this.browser.on('disconnected', () => {
        console.warn('Browser disconnected, clearing state');
        this.browser = null;
        this.activeTabs.clear();
        this.activeRequests.clear();
        this.isInitializing = false;
        this.initPromise = null;
      });

      this.isInitializing = false;
      return this.browser;

    } catch (error) {
      this.isInitializing = false;
      this.initPromise = null;
      console.error('Failed to initialize shared browser:', error.message);
      throw new Error(`Browser initialization failed: ${error.message}`);
    }
  }

  /**
   * Create a new tab for concurrent processing
   */
  async createProjectTab(projectId) {
    if (!projectId) {
      throw new Error('ProjectId is required');
    }

    // Ensure browser is ready
    await this.initializeBrowser();

    if (!this.browser || this.browser.disconnected) {
      throw new Error('Browser is not available');
    }

    try {
      // Create new tab for project
      const page = await this.browser.newPage();
      
      if (!page) {
        throw new Error('Failed to create new tab');
      }

      // Store tab reference
      this.activeTabs.set(projectId, page);
      
      logWithContext(`project:${projectId}`, `Created new tab (total active: ${this.activeTabs.size})`);
      
      return page;

    } catch (error) {
      console.error(`Failed to create tab for project ${projectId}:`, error.message);
      throw new Error(`Tab creation failed: ${error.message}`);
    }
  }

  /**
   * Close tab for a specific project
   */
  async closeProjectTab(projectId) {
    if (!projectId || !this.activeTabs.has(projectId)) {
      return;
    }

    try {
      const page = this.activeTabs.get(projectId);
      
      if (page && !page.isClosed()) {
        await page.close();
        logWithContext(`project:${projectId}`, 'Tab closed successfully');
      }
      
      this.activeTabs.delete(projectId);
      logWithContext(`project:${projectId}`, `Tab cleanup completed (remaining: ${this.activeTabs.size})`);

    } catch (error) {
      console.error(`Error closing tab for project ${projectId}:`, error.message);
      // Still remove from active tabs even if close failed
      this.activeTabs.delete(projectId);
    }
  }

  /**
   * Process single page for a project with concurrent support
   */
  async processPage(url, projectId) {
    if (!url || !projectId) {
      throw new Error('URL and projectId are required');
    }

    // Track this request as active
    this.activeRequests.add(projectId);

    let page = null;
    
    try {
      // Create dedicated tab for this project (no reuse for concurrency)
      page = await this.createProjectTab(projectId);
      
      // Process the single page
      const result = await processSinglePage(page, url, projectId);
      
      return result;

    } catch (error) {
      logError(`project:${projectId}`, error, { url });
      throw error;
    } finally {
      // Always clean up the tab after processing
      try {
        await this.closeProjectTab(projectId);
      } catch (cleanupError) {
        console.error(`Cleanup error for ${projectId}:`, cleanupError.message);
      }
      
      // Remove from active requests
      this.activeRequests.delete(projectId);
    }
  }

  /**
   * Process multiple pages concurrently
   */
  async processPagesConcurrently(requests) {
    if (!Array.isArray(requests) || requests.length === 0) {
      return [];
    }

    console.log(`Starting concurrent processing of ${requests.length} requests`);

    // Process all requests in parallel using Promise.allSettled
    const processingPromises = requests.map(({ url, projectId }) => {
      return this.processPage(url, projectId).catch(error => {
        // Return error result instead of throwing to maintain isolation
        return {
          url,
          status: 'error',
          error: error.message,
          content: '',
          metadata: {
            title: 'Processing Failed',
            timestamp: new Date().toISOString()
          },
          timing: {
            start: new Date().toISOString(),
            end: new Date().toISOString(),
            duration: 0
          }
        };
      });
    });

    // Wait for all requests to complete (success or failure)
    const results = await Promise.allSettled(processingPromises);

    console.log(`Concurrent processing completed: ${requests.length} requests processed`);

    // Extract values from settled promises
    return results.map((result, index) => {
      const { url, projectId } = requests[index];
      
      if (result.status === 'fulfilled') {
        return result.value;
      } else {
        // Handle any unexpected promise rejections
        return {
          url,
          status: 'error',
          error: result.reason?.message || 'Unknown processing error',
          content: '',
          metadata: {
            title: 'Processing Failed',
            timestamp: new Date().toISOString()
          },
          timing: {
            start: new Date().toISOString(),
            end: new Date().toISOString(),
            duration: 0
          }
        };
      }
    });
  }

  /**
   * Get browser status
   */
  getStatus() {
    return {
      browserActive: !!(this.browser && !this.browser.disconnected),
      activeTabs: this.activeTabs.size,
      activeRequests: this.activeRequests.size,
      isInitializing: this.isInitializing,
      tabProjects: Array.from(this.activeTabs.keys()),
      requestProjects: Array.from(this.activeRequests)
    };
  }

  /**
   * Clean up all tabs and browser
   */
  async cleanup() {
    console.log('Starting browser cleanup...');
    
    // Close all active tabs
    const tabClosePromises = [];
    for (const [projectId, page] of this.activeTabs) {
      tabClosePromises.push(
        this.closeProjectTab(projectId).catch(error => 
          console.error(`Error closing tab for ${projectId}:`, error.message)
        )
      );
    }
    
    await Promise.allSettled(tabClosePromises);
    
    // Close browser
    if (this.browser && !this.browser.disconnected) {
      try {
        await this.browser.close();
        console.log('Shared browser closed successfully');
      } catch (error) {
        console.error('Error closing browser:', error.message);
      }
    }
    
    // Reset state
    this.browser = null;
    this.activeTabs.clear();
    this.activeRequests.clear();
    this.isInitializing = false;
    this.initPromise = null;
    
    console.log('Browser cleanup completed');
  }

  /**
   * Force restart browser (recovery mechanism)
   */
  async restartBrowser() {
    console.log('Restarting shared browser...');
    
    await this.cleanup();
    
    // Force garbage collection if available
    if (global.gc) {
      try {
        global.gc();
      } catch (gcError) {
        // Ignore GC errors
      }
    }
    
    // Small delay before restart
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    await this.initializeBrowser();
    
    console.log('Browser restart completed');
  }
}

// Create singleton instance
const browserManager = new SharedBrowserManager();

/**
 * Main crawl function - now supports concurrent processing
 */
const crawlWebsite = async (options, projectId) => {
  const { url } = options || {};

  if (!url) {
    throw new Error('URL is required');
  }

  if (!projectId) {
    throw new Error('ProjectId is required');
  }

  // Validate URL
  try {
    const urlObj = new URL(url);
    if (!['http:', 'https:'].includes(urlObj.protocol)) {
      throw new Error('URL must use HTTP or HTTPS protocol');
    }
  } catch (error) {
    throw new Error(`Invalid URL: ${error.message}`);
  }

  console.log(`[${projectId}] Processing single page: ${url}`);

  try {
    // Process single page using shared browser with concurrent support
    const result = await browserManager.processPage(url, projectId);
    
    console.log(`[${projectId}] Page processing completed: ${result.status}`);
    
    // Return as array for compatibility with existing report generation
    return [result];

  } catch (error) {
    console.error(`[${projectId}] Critical error during page processing:`, error.message);
    
    // Attempt browser recovery on critical errors
    if (error.message.includes('Browser') || 
        error.message.includes('Target closed') ||
        error.message.includes('Session closed')) {
      
      console.log(`[${projectId}] Attempting browser recovery...`);
      try {
        await browserManager.restartBrowser();
      } catch (recoveryError) {
        console.error(`[${projectId}] Browser recovery failed:`, recoveryError.message);
      }
    }
    
    throw error;
  }
};

/**
 * Concurrent crawl function for batch processing
 */
const crawlWebsiteConcurrent = async (requests) => {
  if (!Array.isArray(requests) || requests.length === 0) {
    throw new Error('Requests array is required');
  }

  // Validate all requests
  for (const request of requests) {
    const { url, projectId } = request;
    
    if (!url || !projectId) {
      throw new Error('Each request must have url and projectId');
    }

    try {
      const urlObj = new URL(url);
      if (!['http:', 'https:'].includes(urlObj.protocol)) {
        throw new Error(`Invalid URL protocol: ${url}`);
      }
    } catch (error) {
      throw new Error(`Invalid URL in request: ${error.message}`);
    }
  }

  console.log(`Starting concurrent processing of ${requests.length} pages`);

  try {
    // Process all pages concurrently
    const results = await browserManager.processPagesConcurrently(requests);
    
    console.log(`Concurrent processing completed: ${results.length} results`);
    
    return results;

  } catch (error) {
    console.error('Critical error during concurrent processing:', error.message);
    
    // Attempt browser recovery on critical errors
    if (error.message.includes('Browser') || 
        error.message.includes('Target closed') ||
        error.message.includes('Session closed')) {
      
      console.log('Attempting browser recovery after concurrent processing error...');
      try {
        await browserManager.restartBrowser();
      } catch (recoveryError) {
        console.error('Browser recovery failed:', recoveryError.message);
      }
    }
    
    throw error;
  }
};

/**
 * Health check function
 */
const getBrowserStatus = () => {
  return browserManager.getStatus();
};

/**
 * Graceful shutdown
 */
const shutdown = async () => {
  await browserManager.cleanup();
};

// Handle process termination
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGQUIT', shutdown);

module.exports = {
  crawlWebsite,
  crawlWebsiteConcurrent,
  getBrowserStatus,
  shutdown
};