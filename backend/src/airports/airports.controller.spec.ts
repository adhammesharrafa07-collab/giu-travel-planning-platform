
import { Test, TestingModule } from '@nestjs/testing';
import { AirportsController } from './airports.controller.js';
import { AirportsService } from './airports.service.js';

describe('AirportsController', () => {
  let controller: AirportsController;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AirportsController],
      providers: [
        {
          provide: AirportsService,
          useValue: {},
        },
      ],
    }).compile();

    controller = module.get<AirportsController>(AirportsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });
});
