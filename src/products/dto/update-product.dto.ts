import { IsString, IsNumber, IsOptional, IsArray, IsObject, MaxLength, Min, Max, IsBoolean } from 'class-validator';

export class UpdateProductDto {
  @IsOptional() @IsString() @MaxLength(500) title?: string;
  @IsOptional() @IsString() @MaxLength(10000) description?: string;
  @IsOptional() @IsString() @MaxLength(255) brand?: string;
  @IsOptional() @IsString() @MaxLength(50) ean?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(1000000) price?: number;
  @IsOptional() @IsNumber() @Min(0) stock?: number;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsArray() images?: string[];
  @IsOptional() @IsObject() attributes?: Record<string, any>;
}
