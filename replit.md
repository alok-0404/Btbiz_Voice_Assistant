# Replit setup

## Run

The project uses the `Start application` workflow:

```sh
PORT=5000 npm start
```

The HTTP and Socket.IO service is available on port `5000`. The Gemini
AudioSocket bridge listens on port `9092` by default.

## Required secret

Set the `GEMINI_API_KEY` secret before starting the service. The application
exits during startup when this secret is missing.

## Quick checks

- `GET /health` returns `{"status":"ok"}`
- `GET /` returns the service and Socket.IO connection details