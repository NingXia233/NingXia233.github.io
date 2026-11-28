# frozen_string_literal: true
require 'rubygems'
ENV['GEM_PATH'] = ([File.expand_path('.studio-gems')] + Gem.path).join(File::PATH_SEPARATOR)
Gem.clear_paths
require 'bundler/setup'
require 'kramdown'
require 'kramdown-parser-gfm'
require 'json'
require 'yaml'
require 'date'
require 'digest'
require 'cgi'

STDIN.set_encoding('UTF-8')
STDOUT.set_encoding('UTF-8')
STDOUT.sync = true

def article(file)
  raise '无效的文章路径' unless %r{\A_posts/[^/\\:]+\.md\z}.match?(file)
  raw = File.binread(file)
  text = raw.dup.force_encoding('UTF-8').gsub("\r\n", "\n")
  match = /\A---\n(.*?)\n---[ \t]*(?:\n|\z)/m.match(text)
  raise '文稿缺少 YAML 头' unless match
  info = YAML.safe_load(match[1], permitted_classes: [Date, Time]) || {}
  [info, match.post_match, Digest::SHA256.hexdigest(raw)]
end

# Kramdown uses double dollars for both inline and display math. Accept
# single-dollar inline input in the notebook, leaving literal code untouched.
def canonical_math(text)
  fence = nil
  display = false
  ticks = nil
  text.lines.map do |line|
    marker = line[/\A {0,3}(\x60{3,}|~{3,})/, 1]
    if fence
      fence = nil if line.match?(/\A {0,3}#{Regexp.escape(fence[0])}{#{fence.size},}\s*\z/)
      next line
    elsif marker && !ticks && !display
      fence = marker
      next line
    elsif !ticks && line.strip == '$$'
      display = !display
      next line
    elsif display || line.start_with?('    ', "\t")
      next line
    end
    line.gsub(/\\.|(\x60+)|\$\$[^\n]*?\$\$|(?<!\$)\$(?![\s$])((?:\\.|[^\n$\\])+?)(?<!\s)\$(?![\d$])/) do |token|
      if (delimiter = Regexp.last_match(1))
        ticks = ticks == delimiter ? nil : ticks || delimiter
        token
      elsif !ticks && (Regexp.last_match(2) || token.start_with?('$$'))
        single = Regexp.last_match(2)
        tex = single || token[2...-2]
        if tex.include?('|') && (single || token != line.strip)
          # An unescaped pipe makes GFM parse a paragraph as a table.
          # Keep the original TeX (including array and braket separators).
          escaped = CGI.escapeHTML(tex).gsub('|', '&#124;')
          '<span class="note-inline-math" markdown="0">\(' + escaped + '\)</span>'
        elsif single && token == line.strip
          '<span markdown="span">$$' + tex + '$$</span>'
        else
          '$$' + tex + '$$'
        end
      else
        token
      end
    end
  end.join
end

def handle(request)
  case request['op']
  when 'posts'
    Dir['_posts/*.md'].filter_map do |file|
      info, = article(file)
      next unless Array(info['categories']).include?('notes')
      { file: file, title: info['title'], topic: info['topic'] || '未分类' }
    end.reverse
  when 'open'
    info, body, version = article(request.fetch('file'))
    raise '仅能在笔记本中打开笔记' unless Array(info['categories']).include?('notes')
    { title: info['title'], topic: info['topic'] || '未分类', description: info['description'] || '',
      body: body.sub(/\A\n/, ''), base: version }
  when 'render'
    html = Kramdown::Document.new(canonical_math(request.fetch('body')), input: 'GFM',
      math_engine: :mathjax, math_engine_opts: { preview: false }, syntax_highlighter: nil).to_html
    { html: html }
  when 'source'
    note = request.fetch('note')
    info = note['base'] ? article(note.fetch('file')).first : { 'layout' => 'post', 'author' => 'Ning Xia', 'categories' => 'notes' }
    info.merge!('title' => note.fetch('title'), 'topic' => note.fetch('topic'), 'description' => note['description'])
    YAML.dump(info, line_width: -1) + "---\n\n" + canonical_math(note.fetch('body')) + "\n"
  end
end

STDIN.each_line do |line|
  begin
    req = JSON.parse(line)
    puts JSON.generate({ value: handle(req) })
  rescue StandardError => e
    puts JSON.generate({ error: e.message })
  end
end
