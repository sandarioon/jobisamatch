import { CallHandler, ExecutionContext, Logger } from '@nestjs/common';
import { of } from 'rxjs';
import { LoggingInterceptor } from './logging.interceptor';

function contextFor(request: Record<string, unknown>, statusCode: number): ExecutionContext {
    return {
        switchToHttp: () => ({
            getRequest: () => request,
            getResponse: () => ({ statusCode }),
        }),
    } as unknown as ExecutionContext;
}

describe('LoggingInterceptor', () => {
    it('логирует вход и выход запроса', async () => {
        const lines: string[] = [];
        jest.spyOn(Logger.prototype, 'log').mockImplementation((message: string) => {
            lines.push(message);
        });

        const interceptor = new LoggingInterceptor();
        const context = contextFor(
            {
                method: 'POST',
                originalUrl: '/jobs',
                ip: '127.0.0.1',
                headers: { origin: 'https://www.linkedin.com' },
            },
            200,
        );
        const next: CallHandler = { handle: () => of({ ok: true }) };

        await new Promise((resolve) => interceptor.intercept(context, next).subscribe(resolve));

        expect(lines[0]).toContain('→ POST /jobs');
        expect(lines[0]).toContain('127.0.0.1');
        expect(lines[0]).toContain('https://www.linkedin.com');
        expect(lines[1]).toContain('← POST /jobs 200');

        jest.restoreAllMocks();
    });
});
