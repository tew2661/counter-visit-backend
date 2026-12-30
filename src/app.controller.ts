import { Controller, Get, Res } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiProduces } from '@nestjs/swagger';
import { readFileSync } from 'node:fs';
import type { Response } from 'express';
import { Public } from './auth/access.decorator';
import { AppService } from './app.service';

@ApiTags('Public')
@Controller()
export class AppController {
  constructor(private readonly app: AppService) {}
  @Public()
  @Get('health')
  @ApiOperation({ summary: 'Application version and database readiness' })
  health() {
    return this.app.health();
  }
  @Public()
  @Get('counter.js')
  @ApiProduces('application/javascript')
  script(@Res() res: Response) {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    res
      .type('application/javascript')
      .send(readFileSync('public/counter.js', 'utf8'));
  }
  @Public()
  @Get('example.html')
  @ApiProduces('text/html')
  example(@Res() res: Response) {
    res.type('text/html').send(readFileSync('public/example.html', 'utf8'));
  }
}
