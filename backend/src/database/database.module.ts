import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { runtimeDataSourceOptions } from './data-source';

@Module({
  imports: [
    // BL-80: the serving pool carries the wait limits; migrations connect
    // through `AppDataSource`, which has none.
    TypeOrmModule.forRoot({
      ...runtimeDataSourceOptions(),
      autoLoadEntities: true,
    }),
  ],
})
export class DatabaseModule {}
