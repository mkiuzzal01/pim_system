import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Category } from '../database/entities/category.entity';

export interface CreateCategoryDto {
  name: string;
  supplierCategory?: string;
  parentId?: string;
}

export interface UpdateCategoryDto {
  name?: string;
  supplierCategory?: string;
  parentId?: string;
}

@Injectable()
export class CategoriesService {
  constructor(
    @InjectRepository(Category)
    private categoryRepository: Repository<Category>,
  ) {}

  async findAll(): Promise<Category[]> {
    return this.categoryRepository.find({
      relations: ['parent', 'children'],
      order: { name: 'ASC' },
    });
  }

  async findOne(id: string): Promise<Category> {
    const category = await this.categoryRepository.findOne({
      where: { id },
      relations: ['parent', 'children', 'products'],
    });

    if (!category) {
      throw new NotFoundException(`Category ${id} not found`);
    }

    return category;
  }

  async create(createDto: CreateCategoryDto): Promise<Category> {
    const category = this.categoryRepository.create(createDto);

    if (createDto.parentId) {
      const parent = await this.findOne(createDto.parentId);
      category.parent = parent;
      category.path = parent.path ? `${parent.path}/${createDto.name}` : createDto.name;
    } else {
      category.path = createDto.name;
    }

    return this.categoryRepository.save(category);
  }

  async update(id: string, updateDto: UpdateCategoryDto): Promise<Category> {
    const category = await this.findOne(id);

    if (updateDto.parentId && updateDto.parentId !== category.parent?.id) {
      const parent = await this.findOne(updateDto.parentId);
      category.parent = parent;
      category.path = parent.path ? `${parent.path}/${category.name}` : category.name;
    }

    Object.assign(category, updateDto);

    return this.categoryRepository.save(category);
  }

  async remove(id: string): Promise<void> {
    const category = await this.findOne(id);

    // Check if category has products
    if (category.products && category.products.length > 0) {
      throw new Error('Cannot delete category with products');
    }

    // Check if category has children
    if (category.children && category.children.length > 0) {
      throw new Error('Cannot delete category with subcategories');
    }

    await this.categoryRepository.remove(category);
  }

  async getTree(): Promise<Category[]> {
    const categories = await this.categoryRepository.find({
      relations: ['children'],
    });

    // Build tree structure
    const rootCategories = categories.filter(cat => !cat.parent);
    return this.buildTree(rootCategories, categories);
  }

  private buildTree(roots: Category[], allCategories: Category[]): Category[] {
    return roots.map(root => ({
      ...root,
      children: this.buildTree(
        allCategories.filter(cat => cat.parent?.id === root.id),
        allCategories,
      ),
    }));
  }
}