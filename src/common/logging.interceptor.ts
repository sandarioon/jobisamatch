import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';

// Каждый запрос логируется на входе: тишина здесь означает, что запрос
// не покинул браузер — так клиентская блокировка отличается от ошибки сервера.
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
    private readonly logger = new Logger('HTTP');

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
        const http = context.switchToHttp();
        const request = http.getRequest();
        const route = `${request.method} ${request.originalUrl}`;

        this.logger.log(`→ ${route} from ${request.ip} origin=${request.headers.origin || '-'}`);

        return next.handle().pipe(
            tap({
                next: () => this.logger.log(`← ${route} ${http.getResponse().statusCode}`),
                error: (error) => this.logger.warn(`✗ ${route} failed: ${error.message}`),
            }),
        );
    }
}
