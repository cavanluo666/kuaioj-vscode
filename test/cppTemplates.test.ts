import { describe, expect, it } from 'vitest';
import {
  CPP_TEMPLATE,
  cppFileNameError,
  defaultCppFileName,
  headerTemplate,
} from '../src/host/cppTemplates';

describe('新建 C++ 文件模板与校验', () => {
  it('源文件模板包含 Hello World 与 main 函数', () => {
    expect(CPP_TEMPLATE).toContain('#include <iostream>');
    expect(CPP_TEMPLATE).toContain('int main()');
    expect(CPP_TEMPLATE).toContain('std::cout << "Hello, World!" << std::endl;');
  });

  it('头文件模板生成大写保护宏', () => {
    const content = headerTemplate('my_header.hpp');
    expect(content).toContain('#ifndef MY_HEADER_HPP');
    expect(content).toContain('#define MY_HEADER_HPP');
    expect(content).toContain('#endif // MY_HEADER_HPP');
    expect(content).toContain('// 声明放在这里');
  });

  it('默认文件名', () => {
    expect(defaultCppFileName(false)).toBe('main.cpp');
    expect(defaultCppFileName(true)).toBe('header.hpp');
  });

  it('源文件扩展名校验', () => {
    expect(cppFileNameError('main.cpp', false)).toBeUndefined();
    expect(cppFileNameError('main.cc', false)).toBeUndefined();
    expect(cppFileNameError('MAIN.CXX', false)).toBeUndefined();
    expect(cppFileNameError('main.txt', false)).toContain('建议以 .cpp / .cc / .cxx 结尾');
  });

  it('头文件扩展名校验', () => {
    expect(cppFileNameError('a.hpp', true)).toBeUndefined();
    expect(cppFileNameError('a.h', true)).toBeUndefined();
    expect(cppFileNameError('a.hh', true)).toBeUndefined();
    expect(cppFileNameError('a.cpp', true)).toContain('建议以 .hpp / .h / .hh 结尾');
  });

  it('空文件名与路径分隔符会被拒绝', () => {
    expect(cppFileNameError('   ', false)).toBe('文件名不能为空');
    expect(cppFileNameError('src/main.cpp', false)).toBe('请不要包含路径分隔符，只输入文件名');
    expect(cppFileNameError('src\\main.cpp', false)).toBe('请不要包含路径分隔符，只输入文件名');
  });
});
