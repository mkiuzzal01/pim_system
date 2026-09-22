import { IsString, IsNumber, IsOptional, IsBoolean, MaxLength, Min, Max } from 'class-validator';

export class CreateDiscountDto {
  @IsString() @MaxLength(255) name: string;
  @IsNumber() @Min(0) minPrice: number;
  @IsOptional() @IsNumber() @Min(0) maxPrice?: number;
  @IsNumber() @Min(0) @Max(100) discountPercent: number;
  @IsOptional() @IsString() supplierId?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
