const express = require('express');
const crawlRoutes = require('./routes/crawlRoute');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '2mb' })); // Reduced limit
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Enhanced memory management for Azure Basic Plan
process.on('warning', (warning) => {
  if (warning.name === 'MaxListenersExceededWarning') {
    console.warn('MaxListenersExceededWarning detected - cleaning up listeners');
  }
});

// Memory monitoring and garbage collection
let memoryCheckInterval;
const startMemoryMonitoring = () => {
  memoryCheckInterval = setInterval(() => {
    const memUsage = process.memoryUsage();
    const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
    const rssUsedMB = Math.round(memUsage.rss / 1024 / 1024);
    
    // Log memory usage every 5 minutes instead of flooding logs
    if (Date.now() % 300000 < 30000) { // Approximately every 5 minutes
      console.log(`Memory usage: ${heapUsedMB}MB heap, ${rssUsedMB}MB RSS`);
    }
    
    // Force garbage collection if heap usage is high (>350MB for Basic Plan)
    if (heapUsedMB > 350 && global.gc) {
      console.log('High memory usage detected, forcing garbage collection...');
      global.gc();
    }
    
    // Emergency shutdown if memory usage is critically high
    if (rssUsedMB > 450) {
      console.error(`CRITICAL: Memory usage ${rssUsedMB}MB exceeds safe limit. Shutting down gracefully...`);
      gracefulShutdown('MEMORY_LIMIT');
    }
  }, 30000); // Check every 30 seconds
};

// Middleware with memory-conscious settings
app.use(express.json({ limit: '5mb' })); // Reduced from 10mb
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Request logging with rate limiting to prevent log spam
let lastLogTime = 0;
app.use((req, res, next) => {
  if (req.path !== '/health') {
    const now = Date.now();
    // Only log every 5 seconds to prevent excessive logging
    if (now - lastLogTime > 5000) {
      const timestamp = new Date().toISOString();
      console.log(`[${timestamp}] ${req.method} ${req.path} - ${req.ip}`);
      lastLogTime = now;
    }
  }
  next();
});

// Enhanced health check endpoint
app.get('/health', (req, res) => {
  try {
    const memUsage = process.memoryUsage();
    const heapUsedMB = Math.round(memUsage.heapUsed / 1024 / 1024);
    const rssUsedMB = Math.round(memUsage.rss / 1024 / 1024);
    const uptime = Math.round(process.uptime());
    
    const healthStatus = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: `${uptime}s`,
      memory: {
        heapUsed: `${heapUsedMB}MB`,
        rss: `${rssUsedMB}MB`,
        external: `${Math.round(memUsage.external / 1024 / 1024)}MB`
      },
      nodeVersion: process.version,
      platform: process.platform
    };
    
    // Warn if memory usage is high
    if (rssUsedMB > 300) {
      healthStatus.status = 'warning';
      healthStatus.warning = 'High memory usage detected';
    }
    
    res.status(200).json(healthStatus);
  } catch (error) {
    console.error('Health check error:', error.message);
    res.status(503).json({ 
      status: 'unhealthy', 
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// Crawl routes
app.use('/', crawlRoutes);

// Enhanced error handler with memory leak prevention
app.use((err, req, res, next) => {
  console.error('Unhandled application error:', err.message);
  
  // Don't log full stack traces in production to save memory
  if (process.env.NODE_ENV === 'development') {
    console.error('Stack trace:', err.stack);
  }

  const statusCode = err.statusCode || err.status || 500;
  const isClientError = statusCode >= 400 && statusCode < 500;

  const errorResponse = {
    error: isClientError ? 'Client Error' : 'Internal Server Error',
    message: isClientError ? err.message : 'An unexpected error occurred',
    timestamp: new Date().toISOString(),
    path: req.path,
    method: req.method
  };

  // Only include stack trace in development
  if (process.env.NODE_ENV === 'development' && err.stack) {
    errorResponse.stack = err.stack;
  }

  res.status(statusCode).json(errorResponse);

  // Force cleanup after errors that might cause memory leaks
  if (statusCode >= 500 && global.gc) {
    setTimeout(() => {
      try {
        global.gc();
      } catch (gcError) {
        // Ignore GC errors
      }
    }, 1000);
  }
});

// Graceful shutdown handler
const gracefulShutdown = (signal) => {
  console.log(`\nReceived ${signal}. Starting graceful shutdown...`);
  
  // Clear memory monitoring interval
  if (memoryCheckInterval) {
    clearInterval(memoryCheckInterval);
  }
  
  // Stop accepting new connections
  server.close((err) => {
    if (err) {
      console.error('Error during server close:', err.message);
      process.exit(1);
    }
    
    console.log('Server closed successfully');
    
    // Force garbage collection before exit
    if (global.gc) {
      try {
        global.gc();
      } catch (gcError) {
        // Ignore GC errors
      }
    }
    
    console.log('Graceful shutdown complete');
    process.exit(0);
  });
  
  // Force exit after 30 seconds if graceful shutdown fails
  setTimeout(() => {
    console.error('Forced shutdown after 30 seconds timeout');
    process.exit(1);
  }, 30000);
};

// Enhanced process event handlers
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGQUIT', () => gracefulShutdown('SIGQUIT'));

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error.message);
  console.error('Stack:', error.stack);
  
  // Force garbage collection before potential restart
  if (global.gc) {
    try {
      global.gc();
    } catch (gcError) {
      // Ignore GC errors
    }
  }
  
  // Allow some time for logging then exit
  setTimeout(() => {
    process.exit(1);
  }, 1000);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  
  // For memory-related rejections, force cleanup
  if (reason && reason.message && reason.message.includes('memory')) {
    if (global.gc) {
      try {
        global.gc();
      } catch (gcError) {
        // Ignore GC errors
      }
    }
  }
});

// Start server with enhanced configuration
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log(`Crawl endpoint: POST http://localhost:${PORT}/crawl`);
  console.log(`Node.js version: ${process.version}`);
  console.log(`Platform: ${process.platform}`);
  console.log(`Memory limit: ${process.env.NODE_OPTIONS || 'default'}`);
  
  // Start memory monitoring after server starts
  startMemoryMonitoring();
});

// Azure-specific timeout handling with generous limits
server.timeout = 300000; // 5 minutes
server.headersTimeout = 310000; // 5 minutes 10 seconds
server.requestTimeout = 300000; // 5 minutes

// Set keep-alive timeout for better connection management
server.keepAliveTimeout = 61000; // 61 seconds (Azure has 60s idle timeout)

module.exports = app;