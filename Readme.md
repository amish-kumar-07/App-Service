# Web Crawler Express Server

An Express-based web crawler that detects errors on websites using Puppeteer. Converted from Azure Functions to run as a standalone Express application with Docker support.

## Features

- **Comprehensive Error Detection**: Detects JavaScript errors, network failures, HTTP errors, broken images, and more
- **Smart Link Extraction**: Extracts links from various sources including navigation menus, data attributes, forms, and image maps
- **Resilient Crawling**: Continues crawling even when individual pages fail
- **Configurable Depth**: Control how deep the crawler should go
- **Same-Origin Support**: Option to crawl only within the same domain
- **Concurrent Processing**: Configurable concurrency for faster crawling
- **Detailed Reporting**: Generates markdown reports with categorized and deduplicated errors
- **Error Deduplication**: Uses Set-based deduplication to eliminate duplicate error entries

## Prerequisites

- Node.js 18 or higher
- Docker (for containerized deployment)

## Quick Start

### 1. Create Project Directory
```bash
mkdir web-crawler-express
cd web-crawler-express
```

### 2. Create Files
Create the following files in your project directory:

#### app.js
Copy the complete Express server code (from the artifacts above)

#### package.json
Copy the package.json content (from the artifacts above)

### 3. Install Dependencies
```bash
npm install
```

### 4. Run the Server
```bash
# Start the server
npm start

# For development with auto-reload (optional)
npm install -g nodemon
npm run dev
```

## Installation Methods

### Method 1: Local Development

```bash
# After creating files and installing dependencies
npm start
```

### Method 2: Docker Deployment

```bash
# Create Dockerfile (copy from artifacts above)
# Build the Docker image
docker build -t puppeteer-cluster-crawler .

# Run the container
docker run -p 3000:3000 puppeteer-cluster-crawler

```


## API Endpoints

### Health Check
```bash
GET http://localhost:3000/health
```
Response:
```json
{
  "status": "healthy",
  "timestamp": "2025-08-31T10:30:00.000Z"
}
```

### Root Endpoint
```bash
GET http://localhost:3000/
```
Returns usage instructions and available endpoints.

### Crawl Website
```bash
POST http://localhost:3000/crawl
Content-Type: application/json

{
    "url":"https://amish-14cdca22.delightfulbeach-d3c50c3b.eastus.azurecontainerapps.io/",
    "maxPages": 10,
    "projectId":"1"
}
```

#### Parameters

- `url` (required): The starting URL to crawl
- `maxPages` (optional, default: 50): Maximum number of pages to crawl
- `crawlDepth` (optional, default: 4): How many levels deep to crawl
- `crawlSameOriginOnly` (optional, default: true): Whether to stay within the same domain
- `maxConcurrency` (optional, default: 2): Number of pages to process simultaneously

### Example Requests

#### Basic crawl with minimal settings
```bash
curl -X POST http://localhost:3000/crawl \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://example.com",
    "maxPages": 10
  }'
```

#### Advanced crawl with custom settings
```bash
curl -X POST http://localhost:3000/crawl \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://mywebsite.com",
    "maxPages": 100,
    "crawlDepth": 5,
    "crawlSameOriginOnly": false,
    "maxConcurrency": 3
  }'
```

#### Using PowerShell (Windows)
```powershell
Invoke-RestMethod -Uri "http://localhost:3000/crawl" -Method POST -ContentType "application/json" -Body '{
  "url": "https://example.com",
  "maxPages": 10
}'
```

## Project Structure

After setup, your directory should look like this:
```
web-crawler-express/
├── app.js              # Main Express application
├── package.json        # Node.js dependencies and scripts
├── package-lock.json   # Dependency lock file (created after npm install)
├── node_modules/       # Dependencies (created after npm install)
├── Dockerfile          # Docker configuration (optional)
├── docker-compose.yml  # Docker Compose setup (optional)
├── .dockerignore       # Docker ignore file (optional)
└── README.md          # This documentation
```

## Troubleshooting Setup Issues

### "Cannot find module" Error
If you get an error like `Error: Cannot find module 'C:\Users\...\app.js'`:

1. **Check if app.js exists**:
   ```bash
   ls -la    # On Linux/Mac
   dir       # On Windows
   ```

2. **Verify you're in the correct directory**:
   ```bash
   pwd       # Shows current directory
   ```

3. **Make sure app.js has content**:
   ```bash
   wc -l app.js     # Should show more than 0 lines
   head app.js      # Should show the Express code
   ```

4. **Create app.js if missing**:
   - Copy the complete Express server code from the artifact
   - Save it as `app.js` in your project directory

### File Creation Steps
1. Create `app.js` and copy the Express server code
2. Create `package.json` and copy the package configuration
3. Run `npm install` to install dependencies
4. Run `npm start` to start the server

## Error Types Detected

- **Navigation Errors**: Pages that failed to load
- **JavaScript Errors**: Runtime JavaScript exceptions
- **Network Errors**: Failed resource requests
- **HTTP Errors**: 4xx and 5xx status codes
- **Broken Images**: Images that failed to load
- **Console Warnings**: Browser console warnings and assertions

## Docker Configuration

The Docker image includes:

- Node.js 18 runtime
- Google Chrome Stable
- All necessary Chrome dependencies
- Non-root user for security
- Health checks for Chrome availability
- Optimized for headless operation

## Environment Variables

- `PORT`: Server port (default: 3000)
- `NODE_ENV`: Environment mode (production/development)
- `PUPPETEER_EXECUTABLE_PATH`: Path to Chrome executable
- `CHROME_BIN`: Chrome binary path
- `PUPPETEER_SKIP_CHROMIUM_DOWNLOAD`: Skip Puppeteer's Chrome download

## Security Considerations

- The application runs as a non-root user in Docker
- Chrome runs with security flags (`--no-sandbox`, `--disable-setuid-sandbox`)
- Request size is limited to 10MB
- Browser instances are properly cleaned up after each request

## Troubleshooting

### Common Issues

1. **Chrome not found**: Ensure Chrome is installed or use the Docker image
2. **Permission denied**: Make sure the application has proper file permissions
3. **Memory issues**: Increase Docker memory limits or reduce concurrency
4. **Timeout errors**: Increase timeout values or reduce the number of pages

### Docker Issues

```bash
# Check if Chrome is working in the container
docker run web-crawler google-chrome-stable --version

# View container logs
docker logs <container_id>

# Interactive debugging
docker run -it web-crawler /bin/bash
```

## Development

### Project Structure

```
.
├── app.js              # Main Express application
├── package.json        # Node.js dependencies
├── Dockerfile          # Docker configuration
├── docker-compose.yml  # Docker Compose setup
└── README.md          # This file
```

### Adding Features

The crawler is modular and can be extended by:

1. Adding new error detection logic in `checkPageForErrors`
2. Extending link extraction in `extractLinks`
3. Modifying the markdown report format in `generateMarkdownReport`
4. Adding new endpoints to the Express application

## Performance Notes

- Default concurrency is set to 2 to balance speed and resource usage
- Pages timeout after 60 seconds to prevent hanging
- Browser instances are reused efficiently
- Memory is managed by closing pages after processing

## License

MIT License - see package.json for details  
