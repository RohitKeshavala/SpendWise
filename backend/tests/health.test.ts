import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../src/index.js';

describe('GET /api/health', () => {
  it('should return status 200 with ok and valid ISO timestamp', async () => {
    const response = await request(app).get('/api/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.timestamp).toBeDefined();
    
    const parsedDate = new Date(response.body.timestamp);
    expect(parsedDate.toISOString()).toBe(response.body.timestamp);
  });
});
