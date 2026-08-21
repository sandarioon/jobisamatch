import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from './data-source';
import { ensureUserDataDir } from './user-data';

// Только этот датасорс используется CLI-командами (migration:generate,
// migration:run) — им нужен реально существующий каталог до открытия файла БД.
// Приложение сюда не заходит: оно вызывает buildDataSourceOptions() напрямую
// через TypeOrmModule, а каталог создаёт main.ts перед стартом Nest.
ensureUserDataDir();

// Датасорс для CLI. Миграции подключены глобом (а не классами, как в
// приложении), потому что CLI работает с исходниками через ts-node и может
// разрезолвить .ts-путь.
export default new DataSource({
    ...buildDataSourceOptions(),
    migrations: ['src/migrations/*.ts'],
});
