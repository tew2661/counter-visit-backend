import {
  Body,
  Controller,
  Get,
  Headers,
  Post,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { WebsitePage, SavedSite, Report, VisitPage } from './responses';
import {
  ApiCreatedResponse,
  ApiOkResponse,
  ApiCookieAuth,
  ApiHeader,
  ApiOperation,
  ApiProduces,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  IsIn,
} from 'class-validator';
import { Readable } from 'node:stream';
import moment from 'moment-timezone';
import { Permission, type AuthRequest } from '../auth/access.decorator';
import { AnalyticsService, dateRange } from './analytics.service';
import { NewSite, SitesService } from './sites/sites.service';

class Pagination {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Matches(/^[1-9]\d{0,7}$/)
  page?: string;
  @ApiPropertyOptional({ example: 30, maximum: 100 })
  @IsOptional()
  @Matches(/^(?:[1-9]\d?|100)$/)
  size?: string;
}
class SitesQuery extends Pagination {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  search?: string;
}
class ReportQuery extends Pagination {
  @ApiPropertyOptional({
    format: 'date',
    description: 'Included, Bangkok time, default today minus 13 days',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;
  @ApiPropertyOptional({
    format: 'date',
    description: 'Included, Bangkok time, default today',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^[\w-]{0,80}$/) site?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['', 'Mobile', 'Tablet', 'Desktop', 'Other'])
  device?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn([
    '',
    'Chrome',
    'Edge',
    'Firefox',
    'Samsung Internet',
    'Safari',
    'Opera',
    'Other',
  ])
  browser?: string;
}
@ApiTags('Reports & sites')
@ApiCookieAuth('visitly_access')
@Controller('admin')
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly sites: SitesService,
  ) {}
  @ApiOkResponse({ type: WebsitePage })
  @Get('sites')
  @Permission('reports.read')
  @ApiOperation({ summary: 'เว็บไซต์และสถิติสะสม แบ่งหน้าและค้นหาตามชื่อหรือที่อยู่' })
  async list(@Query() query: SitesQuery) {
    const origin = process.env.PUBLIC_ORIGIN;
    return {
      ...(await this.analytics.listSites(query)),
      today: moment.tz('Asia/Bangkok').format('YYYY-MM-DD'),
      origin,
      collectorOrigin: origin,
      demo: false,
    };
  }
  @ApiCreatedResponse({ type: SavedSite })
  @Post('sites')
  @Permission('sites.write')
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'UUID v4 per action',
  })
  @ApiHeader({ name: 'X-Visitly-CSRF', required: true })
  @ApiOperation({ summary: 'ลงทะเบียนเว็บไซต์ใหม่' })
  create(
    @Req() req: AuthRequest,
    @Headers('idempotency-key') key: string,
    @Body() site: NewSite,
  ) {
    return this.sites.create(req.user.id, key, site);
  }
  @ApiOkResponse({ type: Report })
  @Get('report')
  @Permission('reports.read')
  @ApiOperation({ summary: 'สรุปรายวัน เปรียบเทียบช่วงก่อนหน้า แยกอุปกรณ์และเบราว์เซอร์' })
  report(@Query() query: ReportQuery) {
    return this.analytics.report(query);
  }
  @ApiOkResponse({ type: VisitPage })
  @Get('history')
  @Permission('reports.read')
  @ApiOperation({ summary: 'ประวัติเรียงจากล่าสุด รวม IP และอุปกรณ์' })
  history(@Query() query: ReportQuery) {
    return this.analytics.history(query);
  }
  @Get('export.csv')
  @Permission('reports.read')
  @ApiProduces('text/csv')
  @ApiOperation({ summary: 'ดาวน์โหลดประวัติทั้งหมดภายใต้ตัวกรองเดียวกัน' })
  async export(@Query() query: ReportQuery) {
    const { from, to } = dateRange(query);
    return new StreamableFile(
      Readable.from(await this.analytics.csvRows(query)),
      {
        type: 'text/csv; charset=utf-8',
        disposition: `attachment; filename="visits-${from}-${to}.csv"`,
      },
    );
  }
}
