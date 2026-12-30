import {
  Body,
  Controller,
  Get,
  ForbiddenException,
  Header,
  HttpCode,
  Options,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import { IsUUID, Matches, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import { Public } from '../auth/access.decorator';
import { CollectorService } from './collector.service';

class VisitEvent {
  @ApiProperty({
    format: 'uuid',
    description: 'UUID v4 retained in localStorage per site',
  })
  @IsUUID('4')
  visitorId: string;
  @ApiProperty({
    format: 'uuid',
    description: 'One UUID v4 per page load. Reuse for retries.',
  })
  @IsUUID('4')
  eventId: string;
  @ApiProperty({ example: '/web1/' })
  @Matches(/^\/[^\p{Cc}]*$/u)
  @MaxLength(1024)
  path: string;
}
class Counter {
  @ApiProperty({ example: 42 }) totalVisits: number;
  @ApiProperty({ example: 29 }) uniqueVisitors: number;
}

@ApiTags('Counter')
@Controller('sites/:id')
export class CollectorController {
  constructor(private readonly collector: CollectorService) {}
  private async allow(
    id: string,
    req: Request,
    res: Response,
    required = true,
  ) {
    const site = await this.collector.site(id);
    res.vary('Origin');
    if ((required || req.headers.origin) && site.origin !== req.headers.origin)
      throw new ForbiddenException('ที่อยู่เว็บไซต์ไม่ตรงกับที่ลงทะเบียนไว้');
    res.set('Access-Control-Allow-Origin', site.origin);
    return site;
  }
  @Public()
  @Options(['visits', 'count'])
  @HttpCode(204)
  @Header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  @Header('Access-Control-Allow-Headers', 'Content-Type')
  async options(
    @Param('id') id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.allow(id, req, res);
  }
  @Public()
  @Get('count')
  @ApiOkResponse({ type: Counter })
  @ApiOperation({
    summary: 'Read the cumulative count without recording a visit',
  })
  async count(
    @Param('id') id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.allow(id, req, res, false);
    return this.collector.count(id);
  }
  @Public()
  @Post('visits')
  @ApiCreatedResponse({ type: Counter })
  @ApiOkResponse({
    type: Counter,
    description: 'Duplicate event ID with identical payload',
  })
  @ApiOperation({
    summary: 'Record a single page load from the registered Origin',
  })
  async track(
    @Param('id') id: string,
    @Body() body: VisitEvent,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const site = await this.allow(id, req, res);
    const ip = (req.ip || req.socket.remoteAddress || 'unknown').replace(
      /^::ffff:/,
      '',
    );
    res.status(
      (await this.collector.record(site, body, ip, req.get('User-Agent') || ''))
        ? 201
        : 200,
    );
    return this.collector.count(id);
  }
}
