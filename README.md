# Visitly API 2.0.0

ระบบ Counter Visit สำหรับ PostgreSQL 17 พัฒนาจาก Nest CLI 12.1.0 ด้วย TypeScript, NestJS, TypeORM, Swagger และ Jest ใช้คู่กับ counter-visit-frontend 2.0.0 บน main

## เริ่มใช้

ใช้ Node.js 22.13 ขึ้นไปในสาย 22 สร้างฐาน counter_visit และผู้ใช้ counter_app ที่เป็นเจ้าของฐานหรือมีสิทธิ์สร้างตารางใน public จากนั้นทำงานที่ราก backend

```sh
npm ci
cp .env.example .env
npm run build
```

ใส่ DB_PASSWORD ให้ตรงกับ PostgreSQL ใช้ `openssl rand -hex 32` แยกกันสองครั้งสำหรับ JWT_SECRET และ JWT_REFRESH_SECRET ตั้ง ADMIN_PASSWORD_SHA256 เป็น SHA256 hex ของรหัสผ่านสุ่มยาวที่เก็บในที่ปลอดภัย ตัวอย่างสร้างและคัดลอกค่าในเครื่องส่วนตัวครั้งเดียว

```sh
node -e "const c=require('node:crypto'),p=c.randomBytes(24).toString('base64url'); console.log('Password',p); console.log('ADMIN_PASSWORD_SHA256='+c.createHash('sha256').update(p).digest('hex'))"
```

ตั้งค่า origin ให้ครบก่อน migration ครั้งแรก เว็บเดโม 3 เว็บผูกกับที่อยู่แรกใน ALLOWED_ORIGINS และ /api/example.html ใช้ PUBLIC_ORIGIN การเปลี่ยนโดเมนภายหลังต้องแก้ทะเบียนเว็บผ่าน migration เช่นกัน

```sh
npm run migration:show
npm run migration:run
npm run migration:show
npm run start:dev
```

เปิด [Swagger](http://127.0.0.1:3000/api/docs) หรือ [OpenAPI JSON](http://127.0.0.1:3000/api/openapi.json) ใช้ GET /api/health เพื่อตรวจฐานและเวอร์ชันที่อ่านจาก package.json โหมด production ใช้ npm run start:prod หลัง build ภายใน container รัน node dist/main.js

## การเชื่อมต่อและการย้ายฐานข้อมูล

- ใช้ DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD, DB_DATABASE แยกกันทั้ง runtime และ CLI แยก database ออกจากเครือข่ายสาธารณะ เมื่ออัปเกรดแยก host, port, user, password และชื่อฐานจาก config เดิมในเครื่องเซิร์ฟเวอร์ก่อน แล้วตรวจ login ด้วย DB user ของงานนี้
- ตั้ง APP_PROTOCOL และ PUBLIC_ORIGIN ตาม URL ที่เบราว์เซอร์ใช้ ระบุ ALLOWED_HOSTS แบบชื่อ host หรือ IP คั่นด้วย comma และระบุ ALLOWED_ORIGINS แบบ scheme + host + port ห้าม wildcard ตั้ง TRUST_PROXY_HOPS=1 เฉพาะหลัง Nginx ที่เขียนทับ X-Forwarded-For เปิดใช้ค่าใหม่ด้วยการสร้าง container ใหม่
- ตัวอย่าง HTTP ภายในวง LAN ใช้ APP_PROTOCOL=http, PUBLIC_ORIGIN=http://192.168.1.20:3000, ALLOWED_HOSTS=192.168.1.20, ALLOWED_ORIGINS=http://192.168.1.20:5173,http://192.168.1.20:3000 และ TRUST_PROXY_HOPS=0 คุกกี้บน HTTP ส่งผ่านเครือข่ายแบบไม่เข้ารหัส
- ตัวอย่าง HTTPS ใช้ APP_PROTOCOL=https, PUBLIC_ORIGIN=https://test-counter.tewpaponwit.com, ALLOWED_HOSTS=test-counter.tewpaponwit.com,127.0.0.1, ALLOWED_ORIGINS=https://test-counter.tewpaponwit.com และ TRUST_PROXY_HOPS=1 หลัง TLS proxy ที่เส้นทาง /api
- migration แรกตรวจ checksum ของ counter_visit_migrations เมื่อพบฐานเดิม และคง id, เวลาแบบ epoch ms และ visits ทุกแถว รุ่นถัดไปเพิ่ม path_prefix และใช้ unique(origin,path_prefix) เพื่อให้ 3 เว็บอยู่ร่วมโดเมนได้ มีการล็อกตาราง sites ระหว่างเปลี่ยน constraint ควรเลือกช่วงการใช้งานน้อย
- อีก 2 migrations สร้างบัญชี admin แบบใช้ salt และ scrypt, สิทธิ์, เซสชัน, คีย์ป้องกันคำขอซ้ำ และทะเบียนเดโมครั้งเดียว ไม่เติม visits ทดสอบลงฐานใช้งานจริง การเปลี่ยน digest ใน env ภายหลังไม่มีผลต่อรหัสผ่านในฐาน
- สำรองด้วย pg_dump -Fc และตรวจไฟล์ก่อนอัปเกรด รัน migration แบบ transaction ทั้งชุดจากภาพ backend ใหม่เท่านั้น ตรวจสถานะก่อนสลับ container และเก็บ release เดิม ถ้าต้องย้อนให้พักการเขียน ประเมินข้อมูลใหม่ก่อนกู้ลงฐานแยก ทดสอบแล้วจึงสลับ หลีกเลี่ยงการย้อน migration ที่มีเซสชันหรือข้อมูลใช้งานจริง
- ใช้ `npm run migration:create -- src/migrations/Change` หรือ `npm run migration:generate -- src/migrations/Change` ตรวจ SQL ที่ generate ทุกบรรทัด ตารางสิทธิ์และดัชนีบางตัวดูแลด้วย migration โดยตรง เก็บส่วนเหล่านั้นไว้ สั่ง build ใหม่ก่อน run ส่วน `npm run migration:revert` ย้อนครั้งละขั้นและมีตัวป้องกันการลบประวัติในขั้นฐานและเว็บไซต์

## การทำงาน

- src/auth ตรวจคุกกี้ JWT, การหมุน refresh, ลายเซ็น CSRF และสิทธิ์จาก PostgreSQL บัญชี admin ได้ reports.read และ sites.write ผ่าน role_permissions ออกจากระบบจะยกเลิกเซสชัน
- src/collector ตรวจ Origin และรหัสเว็บไซต์ เมื่อ POST /api/sites/{id}/visits รับ visitorId, eventId และ path จะตรวจเหตุการณ์ซ้ำด้วย unique(site_id,event_id) แล้วคืนยอดล่าสุด GET /api/sites/{id}/count อ่านยอดสะสม ตัวอย่างใน public/counter.js การตรวจ Origin จำกัดการเรียกจากเบราว์เซอร์ แต่ผู้ใช้ที่ตั้งใจปลอมคำขอภายนอกยังสร้างข้อมูลได้
- src/analytics ให้ GET /api/admin/sites, report, history, export.csv และ POST sites พร้อม Idempotency-Key ใหม่สำหรับแต่ละงาน ใช้ช่วงเวลารวมวันแรกและวันสุดท้ายตาม Asia/Bangkok หากไม่ระบุใช้ 13 วันก่อนวันนี้ถึงวันนี้ จำกัดช่วง 366 วัน คำขอประวัติและรายชื่อเว็บใช้ page, size สูงสุด 100
- ค่าผู้เข้าชมไม่ซ้ำอิงรหัสที่เบราว์เซอร์เก็บแยกแต่ละเว็บ การล้าง storage หรือเปลี่ยนเครื่องนับเป็นรหัสใหม่ ต้องแจ้งผู้เข้าเว็บเรื่อง IP และกำหนดระยะเก็บที่เหมาะสมก่อนใช้งานจริง

## ตรวจสอบ

```sh
npm run lint
npm test -- --runInBand
```

ชุดตรวจ end-to-end เขียนข้อมูลและทดสอบถอนสิทธิ์ชั่วคราว ใช้ฐานแยกชื่อ counter_visit_test เท่านั้น บน localhost ที่ตั้งค่าจาก .env สำหรับทดสอบ รัน DB_DATABASE=counter_visit_test npm run migration:run จากนั้นกำหนด TEST_ADMIN_PASSWORD เป็นรหัสผ่านของบัญชีทดสอบ และ DB_DATABASE=counter_visit_test npm run test:e2e -- --runInBand

ดู [แผนภาพ ER และ DFD](docs/diagrams.html) และ [ผลวัด 100,000 รายการ](docs/performance/README.md)
