import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';
import type { Request, Response } from 'express';
import { Permission, Public } from './access.decorator';
import { AuthService } from './auth.service';
import { AuthTokens } from './auth-tokens.service';

class LoginDto {
  @ApiProperty({
    format: 'password',
    writeOnly: true,
    minLength: 1,
    maxLength: 1024,
  })
  @IsString()
  @Length(1, 1024)
  password: string;
}
class CsrfResponse {
  @ApiProperty({ description: 'ใช้เป็นค่า X-Visitly-CSRF สำหรับคำขอที่เปลี่ยนข้อมูล' })
  csrfToken: string;
}
class Success {
  @ApiProperty({ example: true })
  ok: boolean;
}
class SessionResponse extends CsrfResponse {
  @ApiProperty({ example: true })
  ok: boolean;
}
const csrfHeader = {
  name: 'X-Visitly-CSRF',
  required: true,
  description: 'ค่าจาก GET /api/admin/csrf หรือการเข้าสู่ระบบล่าสุด',
};

@ApiTags('การเข้าสู่ระบบ')
@ApiForbiddenResponse({ description: 'สิทธิ์ไม่เพียงพอหรือไม่สามารถยืนยันคำขอได้' })
@Controller('admin')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly tokens: AuthTokens,
  ) {}

  @Public()
  @Get('csrf')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'ขอรหัสยืนยันคำขอสำหรับเบราว์เซอร์นี้' })
  @ApiOkResponse({ type: CsrfResponse })
  csrf(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.tokens.csrf(req, res);
  }

  @Public()
  @Post('session')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'เข้าสู่ระบบผู้ดูแลและรับคุกกี้ HttpOnly' })
  @ApiHeader(csrfHeader)
  @ApiOkResponse({ type: SessionResponse })
  @ApiUnauthorizedResponse({ description: 'รหัสผ่านไม่ถูกต้อง' })
  login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.auth.login(req, res, body.password);
  }

  @Permission('reports.read')
  @Get('session')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'ตรวจสอบสถานะเข้าสู่ระบบและสิทธิ์อ่านรายงาน' })
  @ApiCookieAuth('visitly_access')
  @ApiOkResponse({ type: Success })
  @ApiUnauthorizedResponse({ description: 'กรุณาเข้าสู่ระบบอีกครั้ง' })
  session() {
    return { ok: true };
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'หมุนเวียนคุกกี้โดยคงเวลาหมดอายุเดิมของเซสชันไว้' })
  @ApiCookieAuth('visitly_refresh')
  @ApiHeader(csrfHeader)
  @ApiOkResponse({ type: SessionResponse })
  @ApiUnauthorizedResponse({ description: 'เซสชันหมดอายุหรือถูกยกเลิกแล้ว' })
  refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.auth.refresh(req, res);
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  @ApiOperation({ summary: 'ยกเลิกเซสชันและล้างคุกกี้ในเบราว์เซอร์นี้' })
  @ApiHeader(csrfHeader)
  @ApiOkResponse({ type: Success })
  logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.auth.logout(req, res);
  }
}
